package httpapi

import (
	"context"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

const nimbusOut = "https://nimbus.home.lan/signed-out"

// configure saves the fixture's app again with changed OIDC settings.
func (f *oidcFixture) configure(mut func(oidc map[string]any)) {
	in := oidcInput()
	o := in["config"].(map[string]any)["oidc"].(map[string]any)
	o["logout_uris"] = []string{nimbusOut}
	mut(o)
	f.c.must("PUT", "/api/apps/"+f.appID, in, 200)
}

func (f *oidcFixture) idToken(t *testing.T) string {
	t.Helper()
	var tr struct {
		IDToken string `json:"id_token"`
	}
	body(t, f.exchange(f.code(t), verifier).Body, &tr)
	if tr.IDToken == "" {
		t.Fatal("no id_token")
	}
	return tr.IDToken
}

func TestOIDCGroupsClaim(t *testing.T) {
	t.Parallel()
	f := newOIDC(t)
	if _, err := f.l.deps.Pool.Exec(context.Background(), `update owner set display_name = null`); err != nil {
		t.Fatal(err)
	}
	groups := func() []string {
		tok, err := jwt.ParseSigned(f.idToken(t), []jose.SignatureAlgorithm{jose.RS256})
		if err != nil {
			t.Fatal(err)
		}
		var c struct {
			Groups []string `json:"groups"`
			Name   string   `json:"name"`
		}
		if err := tok.UnsafeClaimsWithoutVerification(&c); err != nil {
			t.Fatal(err)
		}
		if c.Name != "civr" {
			t.Fatalf("name = %q, want the username without a display name", c.Name)
		}
		return c.Groups
	}
	if g := groups(); g == nil || len(g) != 0 {
		t.Fatalf("groups without any = %#v, want an empty list", g)
	}
	for _, n := range []string{"family", "admins"} {
		f.c.must("POST", "/api/admin/groups", map[string]any{"name": n, "members": []string{"owner"}}, 201)
	}
	f.c.must("POST", "/api/admin/groups", map[string]any{"name": "others", "members": []string{}}, 201)
	if g := groups(); !slices.Equal(g, []string{"admins", "family"}) {
		t.Fatalf("groups = %v", g)
	}
}

func TestOIDCWithoutPKCE(t *testing.T) {
	t.Parallel()
	f := newOIDC(t)
	noPKCE := f.authorizeURL(func(q url.Values) { q.Del("code_challenge"); q.Del("code_challenge_method") })
	codeFrom := func(u string) string {
		loc, _ := url.Parse(f.c.must("GET", u, nil, 302).Header().Get("Location"))
		return loc.Query().Get("code")
	}
	if codeFrom(noPKCE) != "" {
		t.Fatal("an app signs in without PKCE by default")
	}
	f.configure(func(o map[string]any) { o["no_pkce"] = true })
	if w := f.exchange(codeFrom(noPKCE), ""); w.Code != 200 {
		t.Fatalf("no PKCE: %d %s", w.Code, w.Body)
	}
	// A stripped challenge shows as a verifier nobody asked for.
	if w := f.exchange(codeFrom(noPKCE), verifier); w.Code != 400 {
		t.Fatalf("verifier without challenge: %d", w.Code)
	}
	// An app that does send PKCE is still held to it.
	if w := f.exchange(f.code(t), ""); w.Code != 400 {
		t.Fatalf("challenge without verifier: %d", w.Code)
	}
}

func TestOIDCPublicApp(t *testing.T) {
	t.Parallel()
	f := newOIDC(t)
	in := oidcInput()
	o := in["config"].(map[string]any)["oidc"].(map[string]any)
	o["public"], o["no_pkce"] = true, true
	f.c.must("PUT", "/api/apps/"+f.appID, in, 400)

	redeem := func(code, v string) *httptest.ResponseRecorder {
		return f.token(url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {nimbusCB},
			"code_verifier": {v}, "client_id": {f.clientID}}, false)
	}
	if w := redeem(f.code(t), verifier); w.Code != 401 {
		t.Fatalf("web app without its secret: %d", w.Code)
	}
	f.configure(func(o map[string]any) { o["public"] = true })
	f.c.must("POST", "/api/apps/"+f.appID+"/secret", nil, 400)
	if w := redeem(f.code(t), ""); w.Code != 400 {
		t.Fatalf("public app without verifier: %d", w.Code)
	}
	w := redeem(f.code(t), verifier)
	if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("public app: %d %s", w.Code, w.Body)
	}
	// Going back to a web app needs a new secret: the old one is gone.
	f.configure(func(map[string]any) {})
	if w := f.exchange(f.code(t), verifier); w.Code != 401 {
		t.Fatalf("old secret still works: %d", w.Code)
	}

	r := httptest.NewRequest("OPTIONS", "/oidc/userinfo", nil)
	r.Host, r.RemoteAddr = setupHost, "192.168.1.30:5000"
	r.Header.Set("Origin", "https://app.home.lan")
	pw := httptest.NewRecorder()
	f.l.h.ServeHTTP(pw, r)
	if pw.Code != 204 || !strings.Contains(pw.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatalf("preflight = %d %v", pw.Code, pw.Header())
	}
	if h := f.c.must("GET", f.authorizeURL(nil), nil, 302).Header(); h.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("authorize reads the session and must not be open to other origins")
	}
}

func TestOIDCLogout(t *testing.T) {
	t.Parallel()
	f := newOIDC(t)
	f.configure(func(map[string]any) {})
	out := func(kv ...string) string {
		q := url.Values{}
		for i := 0; i < len(kv); i += 2 {
			q.Set(kv[i], kv[i+1])
		}
		return "/oidc/logout?" + q.Encode()
	}
	sid := f.c.cookies[SessionCookie]
	alive := func() bool {
		_, err := f.l.deps.Sessions.Peek(context.Background(), sid, f.l.cfg(t), time.Now())
		return err == nil
	}

	// Any site can send the browser here: without a token Keystone asks.
	w := f.c.must("GET", out("client_id", f.clientID, "post_logout_redirect_uri", nimbusOut), nil, 200)
	if !strings.Contains(w.Body.String(), "Do you want to sign out") || !alive() {
		t.Fatal("signed out without asking")
	}
	if csp := w.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "form-action 'self' https://nimbus.home.lan;") {
		t.Fatalf("csp = %s", csp)
	}
	f.c.must("GET", out("id_token_hint", "forged"), nil, 200)
	tok := f.idToken(t)
	f.c.must("GET", out("id_token_hint", tok, "client_id", "other"), nil, 200)
	if !alive() {
		t.Fatal("a bad hint signed out")
	}

	w = f.c.must("GET", out("id_token_hint", tok, "post_logout_redirect_uri", nimbusOut, "state", "s1"), nil, 303)
	if w.Header().Get("Location") != nimbusOut+"?state=s1" || alive() {
		t.Fatalf("location = %q, alive = %v", w.Header().Get("Location"), alive())
	}
	// Signed out already; an unregistered address never gets the browser.
	w = f.c.must("GET", out("id_token_hint", tok, "post_logout_redirect_uri", "https://evil.example/"), nil, 303)
	if w.Header().Get("Location") != "/login" {
		t.Fatalf("location = %q", w.Header().Get("Location"))
	}

	// The button on the page Keystone asks with.
	f.l.fullLogin(f.c)
	sid = f.c.cookies[SessionCookie]
	w = f.c.must("POST", out("client_id", f.clientID, "post_logout_redirect_uri", nimbusOut), nil, 303)
	if w.Header().Get("Location") != nimbusOut || alive() {
		t.Fatalf("location = %q, alive = %v", w.Header().Get("Location"), alive())
	}
}

// Radarr and Sonarr know their one user by a verified e-mail address, and
// ASP.NET sends a state well over a kilobyte for a long return address.
func TestOIDCRadarr(t *testing.T) {
	t.Parallel()
	f := newOIDC(t)
	in := oidcInput()
	in["config"].(map[string]any)["account"] = map[string]any{"email": "thijs@home.example"}
	f.c.must("PUT", "/api/apps/"+f.appID, in, 200)
	state := strings.Repeat("s", 3000)
	loc, _ := url.Parse(f.c.must("GET", f.authorizeURL(func(q url.Values) { q.Set("state", state) }), nil, 302).Header().Get("Location"))
	if loc.Query().Get("state") != state {
		t.Fatalf("state lost: %.80s", loc)
	}
	var tr struct {
		Access string `json:"access_token"`
	}
	body(t, f.exchange(loc.Query().Get("code"), verifier).Body, &tr)
	r := httptest.NewRequest("GET", "/oidc/userinfo", nil)
	r.Host, r.RemoteAddr = setupHost, "192.168.1.30:5000"
	r.Header.Set("Authorization", "Bearer "+tr.Access)
	w := httptest.NewRecorder()
	f.l.h.ServeHTTP(w, r)
	var u struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	body(t, w.Body, &u)
	if u.Email != "thijs@home.example" || !u.Verified {
		t.Fatalf("userinfo = %+v", u)
	}
}
