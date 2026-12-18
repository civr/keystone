package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/civr/keystone/internal/apps"
	"github.com/civr/keystone/internal/crypto"
	"github.com/civr/keystone/internal/rbac"
	"github.com/civr/keystone/internal/session"
)

// Vault (spec §5): credentials for apps without SAML/OIDC/LDAP. Passwords are
// sealed with vault_key, a secret file outside the database.

const maxVaultField = 1024

// vaultApp loads the app in the URL and checks it has stored credentials: a
// vault app, or a gate app that signs in for you.
func (s *server) vaultApp(w http.ResponseWriter, r *http.Request) (apps.App, bool) {
	id, ok := appID(w, r)
	if !ok {
		return apps.App{}, false
	}
	a, err := apps.ByID(r.Context(), s.d.Pool, id)
	if errors.Is(err, apps.ErrNotFound) {
		errNotFound(w, r)
		return a, false
	}
	if err != nil {
		errInternal(w, "vault app", err)
		return a, false
	}
	if a.Protocol != apps.Vault && !(a.Protocol == apps.GateP && a.Config.Gate != nil && a.Config.Gate.SignIn != nil) {
		writeInvalid(w, "protocol", "Only vault apps and gate apps that sign in for you have stored credentials.")
		return a, false
	}
	manage := false
	if g, err := s.grants(r.Context()); err == nil && g.HasFor(rbac.AppsWrite, a.ID) && r.Method == http.MethodPut {
		manage = true // the app's admin sets its credentials without using them
	}
	if !manage && (!s.mayUse(r.Context(), a) || lacksMFA(r.Context(), a)) {
		errNotFound(w, r)
		return a, false
	}
	return a, true
}

func (s *server) getVault(w http.ResponseWriter, r *http.Request) {
	a, ok := s.vaultApp(w, r)
	if !ok {
		return
	}
	if personal(a) {
		var id, title, user string
		var has bool
		err := s.d.Pool.QueryRow(r.Context(), `select i.id::text, i.title, i.username, i.password_sealed is not null or i.provider_id is not null
			from vault_app_items l join vault_items i on i.id = l.item_id
			where l.app_id = $1 and l.user_id is not distinct from $2`, a.ID, vaultOwner(r)).Scan(&id, &title, &user, &has)
		if errors.Is(err, pgx.ErrNoRows) {
			writeJSON(w, http.StatusOK, map[string]any{"personal": true, "item": nil, "username": "", "has_password": false})
			return
		}
		if err != nil {
			errInternal(w, "vault get", err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"personal": true, "item": map[string]string{"id": id, "title": title}, "username": user, "has_password": has})
		return
	}
	var user string
	var has bool
	err := s.d.Pool.QueryRow(r.Context(), `select username, password_sealed is not null from vault_entries where app_id = $1`, a.ID).Scan(&user, &has)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		errInternal(w, "vault get", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"username": user, "has_password": has})
}

func (s *server) putVault(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	a, ok := s.vaultApp(w, r)
	if !ok {
		return
	}
	var in struct {
		Username string  `json:"username"`
		Password *string `json:"password"` // omitted: keep; "": clear
	}
	if !readJSON(w, r, &in) {
		return
	}
	if len(in.Username) > maxVaultField || (in.Password != nil && len(*in.Password) > maxVaultField) {
		writeInvalid(w, "password", "At most 1024 characters.")
		return
	}
	var err error
	if in.Password == nil {
		_, err = s.d.Pool.Exec(ctx, `insert into vault_entries (app_id, username, updated_at) values ($1, $2, now())
			on conflict (app_id) do update set username = excluded.username, updated_at = now()`, a.ID, in.Username)
	} else {
		var sealed *string
		if *in.Password != "" {
			v, serr := crypto.Seal(s.d.Secrets.VaultKey, []byte(*in.Password))
			if serr != nil {
				errInternal(w, "vault seal", serr)
				return
			}
			sealed = &v
		}
		_, err = s.d.Pool.Exec(ctx, `insert into vault_entries (app_id, username, password_sealed, updated_at) values ($1, $2, $3, now())
			on conflict (app_id) do update set username = excluded.username, password_sealed = excluded.password_sealed, updated_at = now()`,
			a.ID, in.Username, sealed)
	}
	if err != nil {
		errInternal(w, "vault put", err)
		return
	}
	s.d.Audit.Log(ctx, actor(ctx), "vault.updated", clientIP(ctx), map[string]any{"id": a.ID, "app": a.Name, "password_changed": in.Password != nil})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// vaultPassword hands out the password for copying, only within
// vault.reconfirm_minutes of the last passkey confirmation.
func (s *server) vaultPassword(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	a, ok := s.vaultApp(w, r)
	if !ok {
		return
	}
	if a.Protocol != apps.Vault {
		writeInvalid(w, "protocol", "Only vault apps have a password to copy.")
		return
	}
	cfg := settingsFrom(ctx)
	if !session.VaultOpen(*SessionFrom(ctx), time.Duration(cfg.Vault.ReconfirmMinutes)*time.Minute, time.Now()) {
		writeError(w, http.StatusForbidden, "stepup_required", "Confirm this with your passkey first.")
		return
	}
	_, pw, err := s.appLogin(r, a)
	if err != nil {
		loginError(w, err)
		return
	}
	s.d.Audit.Log(ctx, actor(ctx), "vault.revealed", clientIP(ctx), map[string]any{"id": a.ID, "app": a.Name})
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{"password": pw})
}

func personal(a apps.App) bool {
	return a.Protocol == apps.Vault && a.Config.Vault != nil && a.Config.Vault.Personal
}

var (
	errNoLogin = errors.New("no password stored")
	errNoItem  = errors.New("no vault item chosen")
)

// appLogin returns the username and password a vault app signs in with for
// this session: the person's own vault item when the app is personal, else
// the app's one shared login.
func (s *server) appLogin(r *http.Request, a apps.App) (string, string, error) {
	ctx := r.Context()
	var user, provID, ref string
	var sealed *string
	var err error
	if personal(a) {
		err = s.d.Pool.QueryRow(ctx, `select i.username, i.password_sealed, coalesce(i.provider_id::text, ''), i.provider_ref
			from vault_app_items l join vault_items i on i.id = l.item_id
			where l.app_id = $1 and l.user_id is not distinct from $2 and i.user_id is not distinct from $2`,
			a.ID, vaultOwner(r)).Scan(&user, &sealed, &provID, &ref)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", errNoItem
		}
	} else {
		err = s.d.Pool.QueryRow(ctx, `select username, password_sealed from vault_entries where app_id = $1`, a.ID).Scan(&user, &sealed)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", errNoLogin
		}
	}
	if err != nil {
		return "", "", err
	}
	if provID != "" {
		sec, err := s.providerSecret(ctx, provID, ref)
		if err != nil {
			return "", "", fmt.Errorf("%w: %v", errProvider, err)
		}
		if sec.Username != "" {
			user = sec.Username
		}
		return user, sec.Password, nil
	}
	if sealed == nil {
		return "", "", errNoLogin
	}
	pw, err := crypto.Open(s.d.Secrets.VaultKey, *sealed)
	return user, string(pw), err
}

var errProvider = errors.New("1Password")

func loginError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errNoItem):
		writeError(w, http.StatusConflict, "no_item", "Choose the login for this app from your vault.")
	case errors.Is(err, errNoLogin):
		writeError(w, http.StatusNotFound, "no_password", "No password is stored for this app.")
	case errors.Is(err, errProvider):
		writeError(w, http.StatusBadGateway, "provider", "The item could not be read from 1Password.")
	default:
		errInternal(w, "vault login", err)
	}
}

// linkVaultItem sets which item from the person's own vault a personal vault
// app signs in with; an empty item_id forgets the choice.
func (s *server) linkVaultItem(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	a, ok := s.vaultApp(w, r)
	if !ok {
		return
	}
	if !personal(a) {
		writeInvalid(w, "item_id", "This app uses one shared login.")
		return
	}
	var in struct {
		ItemID string `json:"item_id"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.ItemID == "" {
		if _, err := s.d.Pool.Exec(ctx, `delete from vault_app_items where app_id = $1 and user_id is not distinct from $2`, a.ID, vaultOwner(r)); err != nil {
			errInternal(w, "vault unlink", err)
			return
		}
		s.d.Audit.Log(ctx, actor(ctx), "vault.item_unlinked", clientIP(ctx), map[string]any{"id": a.ID, "app": a.Name})
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	var title string
	err := s.d.Pool.QueryRow(ctx, `select title from vault_items where id::text = $1 and user_id is not distinct from $2`, in.ItemID, vaultOwner(r)).Scan(&title)
	if errors.Is(err, pgx.ErrNoRows) {
		writeInvalid(w, "item_id", "Choose an item from your own vault.")
		return
	}
	if err != nil {
		errInternal(w, "vault link", err)
		return
	}
	if _, err := s.d.Pool.Exec(ctx, `insert into vault_app_items (app_id, user_id, item_id) values ($1, $2, $3)
		on conflict (app_id, user_id) do update set item_id = excluded.item_id`, a.ID, vaultOwner(r), in.ItemID); err != nil {
		errInternal(w, "vault link", err)
		return
	}
	s.d.Audit.Log(ctx, actor(ctx), "vault.item_linked", clientIP(ctx), map[string]any{"id": a.ID, "app": a.Name, "item": title})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
