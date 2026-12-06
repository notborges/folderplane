package httpapi_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"filecanvas/internal/auth"
	"filecanvas/internal/httpapi"
	"filecanvas/internal/sources"
	"filecanvas/internal/store"
	"filecanvas/internal/transport"
)

func TestSessionActivityRenewsCookiesWhilePollingAndStorageFailuresDoNot(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "accounts.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	accounts, err := auth.New(ctx, db, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(accounts.Close)
	token, err := auth.Bootstrap(ctx, db, "owner")
	if err != nil {
		t.Fatal(err)
	}
	session, err := accounts.Activate(ctx, token, "cobalt orchard lantern 73", "https://files.invalid")
	if err != nil {
		t.Fatal(err)
	}
	proxy := transport.Config{Mode: "proxy", Origin: "https://files.invalid", TrustedProxies: []string{"192.168.20.2/32"}, AllowHTTPBackend: true}
	library := sources.Open(nil, nil)
	t.Cleanup(library.Close)
	handler := httpapi.New(httpapi.Services{Auth: accounts, Library: library}, httpapi.Options{AllowedHosts: []string{"files.invalid"}, Transport: proxy})
	request := func(method, path, csrf string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://files.invalid"+path, strings.NewReader(`{}`))
		r.RemoteAddr = "192.168.20.2:1234"
		r.Header.Set("Origin", "https://files.invalid")
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("X-CSRF-Token", csrf)
		r.Header.Set("Content-Type", "application/json")
		r.AddCookie(&http.Cookie{Name: "__Host-folderplane_session", Value: session.Token})
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, r)
		return response
	}
	oldActivity := time.Now().Add(-6 * 24 * time.Hour).Unix()
	oldExpiry := oldActivity + 604800
	if _, err := db.Exec(`UPDATE sessions SET active_at=?,fresh_at=?,expires_at=? WHERE id=?`, oldActivity, oldActivity, oldExpiry, session.SessionID); err != nil {
		t.Fatal(err)
	}
	response := request("GET", "/api/v1/auth/context", "")
	if response.Code != 200 || len(response.Result().Cookies()) != 0 || decode[struct{ Session auth.Session }](t, response).Session.ExpiresAt.Unix() != oldExpiry {
		t.Fatal("context polling changed the session deadline or cookie")
	}
	if response := request("GET", "/api/v1/sources", ""); response.Code != 200 || len(response.Result().Cookies()) != 0 {
		t.Fatalf("source status polling: %d", response.Code)
	}
	if loaded, err := accounts.Session(ctx, session.Token, proxy.Origin); err != nil || loaded.ExpiresAt.Unix() != oldExpiry {
		t.Fatal("source status polling renewed an idle session")
	}
	if response := request("POST", "/api/v1/account/activity", ""); response.Code != 403 || len(response.Result().Cookies()) != 0 {
		t.Fatal("activity without CSRF renewed a session")
	}
	response = request("POST", "/api/v1/account/activity", session.CSRF)
	cookies := response.Result().Cookies()
	if response.Code != 204 || len(cookies) != 1 {
		t.Fatalf("session renewal: %d", response.Code)
	}
	cookie := cookies[0]
	if !cookie.Secure || !cookie.HttpOnly || cookie.Domain != "" || cookie.Path != "/" || cookie.SameSite != http.SameSiteStrictMode || cookie.Value != session.Token || cookie.MaxAge < 604795 || cookie.MaxAge > 604800 {
		t.Fatal("renewed cookie lost its persistence or security attributes")
	}
	loaded, err := accounts.Session(ctx, session.Token, proxy.Origin)
	if err != nil || loaded.ExpiresAt.Unix() != cookie.Expires.Unix() || loaded.FreshAt.Unix() != oldActivity {
		t.Fatal("cookie and server expiry differ, or activity refreshed credential proof")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/v1/auth/context", "/api/v1/account/sessions"} {
		if response := request("GET", path, ""); response.Code != 500 || len(response.Result().Cookies()) != 0 {
			t.Fatalf("storage failure replaced the cookie or became a sign-out: %s %d", path, response.Code)
		}
	}
}

func TestHTTPSProxyCookiesAndOriginIsolation(t *testing.T) {
	f := newFixture(t, nil)
	proxy := transport.Config{Mode: "proxy", Origin: "https://files.invalid", TrustedProxies: []string{"192.168.20.2/32"}, AllowHTTPBackend: true}
	if err := proxy.Validate("0.0.0.0:8080"); err != nil {
		t.Fatal(err)
	}
	handler := httpapi.New(httpapi.Services{Auth: f.accounts}, httpapi.Options{AllowedHosts: []string{"files.invalid"}, Transport: proxy})
	contextRequest := func(peer, protocol string, cookie *http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://files.invalid/api/v1/auth/context", nil)
		r.RemoteAddr = peer
		r.Header.Set("X-Forwarded-Proto", protocol)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, r)
		return response
	}
	response := contextRequest("192.168.20.2:1234", "https", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("trusted proxy context: %d %s", response.Code, response.Body)
	}
	body := decode[struct {
		Session   auth.Session `json:"session"`
		Encrypted bool         `json:"encrypted"`
	}](t, response)
	cookies := response.Result().Cookies()
	if !body.Encrypted || body.Session.Kind != "preauth" || len(cookies) != 1 {
		t.Fatal("trusted proxy did not report its external HTTPS context")
	}
	cookie := cookies[0]
	if cookie.Name != "__Host-folderplane_session" || !cookie.Secure || !cookie.HttpOnly || cookie.Path != "/" || cookie.Domain != "" || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatalf("unsafe HTTPS session cookie: %s", cookie.Name)
	}
	r := httptest.NewRequest("POST", "http://files.invalid/api/v1/auth/login", strings.NewReader(`{"username":"owner","password":"cobalt orchard lantern 73"}`))
	r.RemoteAddr = "192.168.20.2:1234"
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("Origin", "https://files.invalid")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-CSRF-Token", body.Session.CSRF)
	r.AddCookie(cookie)
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, r)
	if response.Code != http.StatusOK || decode[struct{ Session auth.Session }](t, response).Session.Kind != "full" {
		t.Fatalf("proxy sign-in: %d %s", response.Code, response.Body)
	}
	for _, test := range []struct{ peer, protocol string }{
		{"192.168.20.3:1234", "https"},
		{"192.168.20.2:1234", "http"},
		{"192.168.20.2:1234", ""},
		{"192.168.20.2:1234", "https, http"},
	} {
		response := contextRequest(test.peer, test.protocol, cookie)
		if response.Code != http.StatusForbidden || len(response.Result().Cookies()) != 0 {
			t.Fatalf("accepted untrusted proxy transport: %s %q", test.peer, test.protocol)
		}
	}
	httpSession, err := f.accounts.Login(context.Background(), "owner", "cobalt orchard lantern 73", "http://files.invalid")
	if err != nil {
		t.Fatal(err)
	}
	response = contextRequest("192.168.20.2:1234", "https", &http.Cookie{Name: cookie.Name, Value: httpSession.Token})
	if response.Code != http.StatusOK || decode[struct{ Session auth.Session }](t, response).Session.Kind != "preauth" {
		t.Fatal("an HTTP session authenticated in the external HTTPS origin")
	}
}

func secondAccount(t *testing.T, f fixture) fixture {
	t.Helper()
	ctx := auth.WithIdentity(context.Background(), f.session.Identity)
	_, token, err := f.accounts.CreateAccount(ctx, "reader", "user")
	if err != nil {
		t.Fatal(err)
	}
	session, err := f.accounts.Activate(ctx, token, "cobalt orchard lantern 73", "http://localhost:8080")
	if err != nil {
		t.Fatal(err)
	}
	f.session = session
	return f
}

func TestAccountHTTPBoundaryAndPrivateResources(t *testing.T) {
	f := newFixture(t, nil)
	for _, target := range []string{"/api/v1/sources", "/api/v1/boards", "/api/v1/sources/files/content?path=sample.txt"} {
		if response := f.do(t, "GET", target, "", "Cookie", ""); response.Code != 401 {
			t.Fatalf("anonymous %s: %d", target, response.Code)
		}
	}
	board := decode[struct{ ID string }](t, f.do(t, "POST", "/api/v1/boards", `{"name":"Private notes","document":{}}`))
	if board.ID == "" {
		t.Fatal("board was not created")
	}
	if response := f.do(t, "GET", "/api/v1/sources/files/thumbnail?path=photo.jpg", ""); response.Code != 200 {
		t.Fatalf("warm preview: %d %s", response.Code, response.Body)
	}
	other := secondAccount(t, f)
	for _, target := range []string{"/api/v1/boards/" + board.ID, "/api/v1/sources/files/content?path=sample.txt", "/api/v1/sources/files/thumbnail?path=photo.jpg"} {
		if response := other.do(t, "GET", target, ""); response.Code != 404 {
			t.Fatalf("other account %s: %d %s", target, response.Code, response.Body)
		}
	}
	if response := other.do(t, "GET", "/api/v1/admin/users", ""); response.Code != 403 {
		t.Fatalf("user reached admin: %d", response.Code)
	}
	if response := f.do(t, "POST", "/api/v1/boards", `{"name":"Rejected","document":{}}`, "X-CSRF-Token", ""); response.Code != 403 {
		t.Fatalf("missing CSRF accepted: %d", response.Code)
	}
	ctx := auth.WithIdentity(context.Background(), f.session.Identity)
	if err := f.accounts.SetGrant(ctx, other.session.User.ID, "files", "read"); err != nil {
		t.Fatal(err)
	}
	if response := other.do(t, "GET", "/api/v1/sources/files/content?path=sample.txt", ""); response.Code != 200 || response.Body.String() != "sample" {
		t.Fatalf("read grant failed: %d", response.Code)
	}
	if response := other.do(t, "POST", "/api/v1/sources/files/folders", `{"path":".","name":"Denied"}`); response.Code != 403 {
		t.Fatalf("read grant wrote: %d", response.Code)
	}
	if _, err := os.Stat(filepath.Join(f.root, "Denied")); !os.IsNotExist(err) {
		t.Fatal("denied request changed source")
	}
	response := f.do(t, "GET", "/api/v1/auth/context", "", "Cookie", "")
	body := decode[struct{ Session auth.Session }](t, response)
	cookies := response.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Secure || body.Session.Kind != "preauth" {
		t.Fatal("invalid local HTTP enrollment context")
	}
	login := f.do(t, "POST", "/api/v1/auth/login", `{"username":"owner","password":"cobalt orchard lantern 73"}`, "Cookie", cookies[0].Name+"="+cookies[0].Value, "X-CSRF-Token", body.Session.CSRF)
	if login.Code != 200 || decode[struct{ Session auth.Session }](t, login).Session.Kind != "full" {
		t.Fatalf("HTTP sign-in: %d %s", login.Code, login.Body)
	}
}

func TestJobsCannotBeManagedAcrossAccounts(t *testing.T) {
	f := newJobsFixture(t)
	other := secondAccount(t, f)
	ctx := auth.WithIdentity(context.Background(), f.session.Identity)
	for _, source := range []string{"rw", "other"} {
		if err := f.accounts.SetGrant(ctx, other.session.User.ID, source, "write"); err != nil {
			t.Fatal(err)
		}
	}
	response := f.do(t, "POST", "/api/v1/operations", `{"action":"copy","items":[{"from":{"sourceId":"rw","path":"Inbox/a.txt"},"to":{"sourceId":"other","path":"."}}]}`)
	if response.Code != 202 {
		t.Fatalf("submit: %d %s", response.Code, response.Body)
	}
	job := decode[jobJSON](t, response)
	pollJob(t, f, job.ID, "done")
	for _, request := range []struct{ method, path, body string }{{"GET", "", ""}, {"POST", "/cancel", `{}`}, {"POST", "/decide", `{"conflict":"guessed","decision":"replace"}`}, {"DELETE", "", ""}} {
		response := other.do(t, request.method, fmt.Sprintf("/api/v1/operations/%s%s", job.ID, request.path), request.body)
		if response.Code != 404 {
			t.Fatalf("other account %s job: %d %s", request.method, response.Code, response.Body)
		}
	}
	listing := decode[struct{ Operations []jobJSON }](t, other.do(t, "GET", "/api/v1/operations", ""))
	if len(listing.Operations) != 0 {
		t.Fatal("another account's jobs were listed")
	}
}
