package httpapi

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// appCheck is one line of a connection test: ok, a warning, or a failure.
type appCheck struct {
	Label  string `json:"label"`
	State  string `json:"state"` // ok, warn or fail
	Detail string `json:"detail"`
}

// checkApp tries the addresses Keystone itself will open for an app (its
// address, a login form, the gate's upstream), so a change that can't work
// shows before it is saved.
func (s *server) checkApp(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Targets []struct {
			Label string `json:"label"`
			URL   string `json:"url"`
		} `json:"targets"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if len(in.Targets) == 0 || len(in.Targets) > 4 {
		writeInvalid(w, "targets", "Give 1 to 4 addresses to test.")
		return
	}
	out := make([]appCheck, len(in.Targets))
	for i, t := range in.Targets {
		out[i] = reach(r.Context(), t.Label, t.URL)
	}
	writeJSON(w, http.StatusOK, map[string]any{"checks": out})
}

func reach(ctx context.Context, label, raw string) appCheck {
	c := appCheck{Label: label}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		c.State, c.Detail = "fail", "Not a valid http:// or https:// address."
		return c
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	code, err := get(ctx, u.String(), false)
	if certErr(err) {
		// Home apps often have their own certificate: reachable, but say so.
		if code, err = get(ctx, u.String(), true); err == nil {
			c.State, c.Detail = "warn", "Reachable (HTTP "+strconv.Itoa(code)+"), but its certificate isn’t trusted. Fine for Keystone; the app’s own sign-in may need a trusted one."
			return c
		}
	}
	switch {
	case err == nil && code >= 500:
		c.State, c.Detail = "warn", u.Host+" answers with an error (HTTP "+strconv.Itoa(code)+")."
	case err == nil:
		c.State, c.Detail = "ok", "Reachable (HTTP "+strconv.Itoa(code)+")."
	default:
		c.State, c.Detail = "fail", reason(u.Host, err)
	}
	return c
}

func get(ctx context.Context, target string, insecure bool) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	c := &http.Client{
		Transport: &http.Transport{
			Proxy:           http.ProxyFromEnvironment,
			TLSClientConfig: &tls.Config{InsecureSkipVerify: insecure}, //nolint:gosec // only reads the status; nothing is sent
		},
		// The status of the address itself is enough; a login redirect is an answer.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := c.Do(req)
	if err != nil {
		return 0, err
	}
	resp.Body.Close()
	return resp.StatusCode, nil
}

func certErr(err error) bool {
	var v *tls.CertificateVerificationError
	var ua x509.UnknownAuthorityError
	var h x509.HostnameError
	var ci x509.CertificateInvalidError
	return errors.As(err, &v) || errors.As(err, &ua) || errors.As(err, &h) || errors.As(err, &ci)
}

func reason(host string, err error) string {
	var dns *net.DNSError
	var op *net.OpError
	switch {
	case errors.As(err, &dns):
		return "Keystone can’t find " + host + ": the name doesn’t resolve from the Keystone server."
	case errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &op) && op.Timeout()):
		return host + " did not answer in time. A firewall or the wrong port?"
	case strings.Contains(err.Error(), "connection refused"):
		return host + " refuses the connection: nothing listens on that port."
	case strings.Contains(err.Error(), "server gave HTTP response to HTTPS client"):
		return host + " speaks http, not https. Change the address to http://."
	}
	return "Keystone can’t reach " + host + "."
}
