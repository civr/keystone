package httpapi

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestReach(t *testing.T) {
	t.Parallel()
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer ok.Close()
	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(502) }))
	defer broken.Close()
	selfSigned := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer selfSigned.Close()
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	closed := "http://" + l.Addr().String()
	l.Close()

	for _, c := range []struct{ url, state string }{
		{ok.URL, "ok"},
		{broken.URL, "warn"},
		{selfSigned.URL, "warn"},
		{closed, "fail"},
		{"https://" + ok.Listener.Addr().String(), "fail"}, // https to an http server
		{"ftp://x", "fail"},
	} {
		if got := reach(context.Background(), "App", c.url); got.State != c.state {
			t.Errorf("%s: %s (%s), want %s", c.url, got.State, got.Detail, c.state)
		}
	}
}
