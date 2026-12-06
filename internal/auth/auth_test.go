package auth

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base32"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"filecanvas/internal/store"
)

func TestFactorKeyRotationAndLostKeyRecovery(t *testing.T) {
	s, db, admin := fixture(t)
	secret, _, err := s.StartFactor(actor(admin))
	if err != nil {
		t.Fatal(err)
	}
	seed, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(secret)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.ConfirmFactor(actor(admin), totp(seed, time.Now().Unix()/30-1), testOrigin); err != nil {
		t.Fatal(err)
	}
	s.Close()
	ctx := context.Background()
	next := bytes.Repeat([]byte{1}, 32)
	if err := ValidateKey(ctx, db, next); err == nil {
		t.Fatal("wrong key accepted")
	}
	if err := RotateKey(ctx, db, make([]byte, 32), next); err != nil {
		t.Fatal(err)
	}
	if err := ValidateKey(ctx, db, make([]byte, 32)); err == nil {
		t.Fatal("old key accepted after rotation")
	}
	rotated, err := New(ctx, db, next)
	if err != nil {
		t.Fatal(err)
	}
	var sealed []byte
	if err := db.QueryRow(`SELECT factor FROM users WHERE id=?`, admin.User.ID).Scan(&sealed); err != nil {
		t.Fatal(err)
	}
	plain, err := rotated.unseal(admin.User.ID, sealed)
	if err != nil || !bytes.Equal(plain, seed) {
		t.Fatalf("rotation changed the factor: %v", err)
	}
	rotated.Close()
	replacement := bytes.Repeat([]byte{2}, 32)
	if err := ResetLostKey(ctx, db, replacement); err != nil {
		t.Fatal(err)
	}
	recovered, err := New(ctx, db, replacement)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(recovered.Close)
	session, err := recovered.Login(ctx, "owner", testPassword, testOrigin)
	if err != nil || session.Kind != "enroll" {
		t.Fatalf("lost-key recovery bypassed factor replacement: %v", err)
	}
	if _, err := recovered.Current(actor(session)); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("lost-key challenge has data access: %v", err)
	}
}

const testPassword = "cobalt orchard lantern 73"
const testOrigin = "http://localhost:8080"

func fixture(t *testing.T) (*Service, *sql.DB, Session) {
	t.Helper()
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "accounts.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	s, err := New(ctx, db, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	token, err := Bootstrap(ctx, db, "owner")
	if err != nil {
		t.Fatal(err)
	}
	session, err := s.Activate(ctx, token, testPassword, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	return s, db, session
}

func actor(session Session) context.Context {
	return WithIdentity(context.Background(), session.Identity)
}

func TestRollingSessionsRenewWithoutRefreshingCredentialsOrRevivingExpiredTokens(t *testing.T) {
	s, db, admin := fixture(t)
	ctx := actor(admin)
	now := time.Now().Truncate(time.Second)
	oldActivity := now.Add(-6 * 24 * time.Hour)
	deadline := oldActivity.Add(7 * 24 * time.Hour)
	if _, err := db.Exec(`UPDATE sessions SET active_at=?,fresh_at=?,expires_at=? WHERE id=?`, oldActivity.Unix(), oldActivity.Unix(), deadline.Unix(), admin.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Session(ctx, admin.Token, testOrigin); err != nil {
		t.Fatalf("session expired before seven days: %v", err)
	}
	if err := s.Touch(ctx, admin.SessionID); err != nil {
		t.Fatal(err)
	}
	renewed, err := s.Session(ctx, admin.Token, testOrigin)
	if err != nil || renewed.ExpiresAt.Before(now.Add(7*24*time.Hour)) || renewed.ExpiresAt.After(time.Now().Add(7*24*time.Hour)) {
		t.Fatalf("activity did not renew the session: %v", err)
	}
	if !renewed.FreshAt.Equal(oldActivity) || !errors.Is(s.RequireFresh(ctx), ErrFresh) {
		t.Fatal("activity refreshed credential verification")
	}
	verified, err := s.Reauthenticate(ctx, testPassword, "")
	if err != nil || verified.Token == admin.Token || verified.CSRF == admin.CSRF || s.RequireFresh(ctx) != nil {
		t.Fatalf("fresh verification did not rotate credentials: %v", err)
	}
	if _, err := s.Session(ctx, admin.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("old token survived fresh verification")
	}
	expired, err := s.Login(ctx, "owner", testPassword, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE sessions SET expires_at=? WHERE id=?`, now.Add(-time.Second).Unix(), expired.SessionID); err != nil {
		t.Fatal(err)
	}
	if err := s.Touch(ctx, expired.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Session(ctx, expired.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("activity revived an expired session")
	}
	// An older binary can create legacy rows if the operator rolls back.
	if _, err := db.Exec(`UPDATE sessions SET rolling=0,active_at=?,expires_at=? WHERE id=?`, now.Add(-31*time.Minute).Unix(), now.Add(12*time.Hour).Unix(), expired.SessionID); err != nil {
		t.Fatal(err)
	}
	if err := s.Touch(ctx, expired.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Session(ctx, expired.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("activity revived an idle-expired legacy session")
	}
	listed, err := s.Sessions(ctx)
	if err != nil || len(listed) != 1 || listed[0].ID != admin.SessionID {
		t.Fatalf("session list included expired sign-ins: %v", err)
	}
	if err := s.Logout(ctx); err != nil {
		t.Fatal(err)
	}
	if err := s.Touch(ctx, admin.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Session(ctx, verified.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("activity revived a revoked session")
	}
	partial, err := s.Preauth(ctx, testOrigin, "fixture-client")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Touch(ctx, partial.SessionID); err != nil {
		t.Fatal(err)
	}
	loaded, err := s.Session(ctx, partial.Token, testOrigin)
	if err != nil || loaded.ExpiresAt.Unix() != partial.ExpiresAt.Unix() || loaded.ExpiresAt.After(time.Now().Add(5*time.Minute)) {
		t.Fatalf("activity extended a partial sign-in: %v", err)
	}
}

func TestAccountActivationSessionAndRecoveryBoundaries(t *testing.T) {
	s, db, admin := fixture(t)
	ctx := actor(admin)
	if _, err := Bootstrap(ctx, db, "another"); !errors.Is(err, ErrConflict) {
		t.Fatalf("second bootstrap: %v", err)
	}
	_, token, err := s.CreateAccount(ctx, "reader", "user")
	if err != nil {
		t.Fatal(err)
	}
	var sessions [2]Session
	var results [2]error
	var wg sync.WaitGroup
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sessions[i], results[i] = s.Activate(context.Background(), token, testPassword, testOrigin)
		}(i)
	}
	wg.Wait()
	success := 0
	var reader Session
	for i, err := range results {
		if err == nil {
			success++
			reader = sessions[i]
		}
	}
	if success != 1 {
		t.Fatalf("activation consumed %d times: %v", success, results)
	}
	if _, err := s.Session(ctx, reader.Token, "https://localhost:8080"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("cross-origin session: %v", err)
	}
	if _, err := s.Login(ctx, "reader", "wrong but sufficiently long", testOrigin); !errors.Is(err, ErrCredentials) {
		t.Fatalf("bad password: %v", err)
	}
	if err := s.RequireAdmin(actor(reader)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("reader is admin: %v", err)
	}
	if err := s.Logout(actor(reader)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Session(ctx, reader.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("logged-out session: %v", err)
	}
	reset, err := s.ResetAccount(ctx, reader.User.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Login(ctx, "reader", testPassword, testOrigin); !errors.Is(err, ErrCredentials) {
		t.Fatalf("old password after reset: %v", err)
	}
	if _, err := s.Activate(ctx, reset, testPassword, testOrigin); err != nil {
		t.Fatal(err)
	}
}

func TestFactorVectorsReplayAndRequiredEnrollment(t *testing.T) {
	seed := []byte("12345678901234567890123456789012")
	for _, vector := range []struct {
		at   int64
		want string
	}{{59, "119246"}, {1111111109, "084774"}, {1111111111, "062674"}, {1234567890, "819424"}, {2000000000, "698825"}, {20000000000, "737706"}} {
		if got := totp(seed, vector.at/30); got != vector.want {
			t.Fatalf("RFC 6238 at %d: %s", vector.at, got)
		}
	}
	s, _, admin := fixture(t)
	secret, _, err := s.StartFactor(actor(admin))
	if err != nil {
		t.Fatal(err)
	}
	seed, err = base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(secret)
	if err != nil {
		t.Fatal(err)
	}
	previous := time.Now().Unix()/30 - 1
	admin, codes, err := s.ConfirmFactor(actor(admin), totp(seed, previous), testOrigin)
	if err != nil || len(codes) != 8 {
		t.Fatalf("enroll: %v", err)
	}
	challenge, err := s.Login(context.Background(), "owner", testPassword, testOrigin)
	if err != nil || challenge.Kind != "mfa" {
		t.Fatalf("factor skipped: %v %+v", err, challenge)
	}
	if _, err := s.Current(actor(challenge)); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("challenge has data access: %v", err)
	}
	code := totp(seed, time.Now().Unix()/30)
	if _, err := s.CompleteMFA(actor(challenge), code, testOrigin); err != nil {
		t.Fatal(err)
	}
	challenge, err = s.Login(context.Background(), "owner", testPassword, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteMFA(actor(challenge), code, testOrigin); !errors.Is(err, ErrCredentials) {
		t.Fatalf("OTP replay: %v", err)
	}
	recovery, err := s.CompleteMFA(actor(challenge), codes[0], testOrigin)
	if err != nil || recovery.Kind != "enroll" {
		t.Fatalf("recovery should require enrollment: %v", err)
	}
	if _, err := s.Current(actor(recovery)); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("recovery bypassed enrollment: %v", err)
	}
	if _, err := s.Session(context.Background(), admin.Token, testOrigin); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("recovery retained old session: %v", err)
	}
}

func TestSourceRevocationWaitsForMutationAndCancelsLeases(t *testing.T) {
	s, _, admin := fixture(t)
	ctx := actor(admin)
	if err := s.SyncSources(ctx, []SourceBinding{{ID: "files", Root: "fixture-root"}, {ID: "archive", Root: "archive-root", ReadOnly: true}}); err != nil {
		t.Fatal(err)
	}
	if err := s.Check(ctx, "files", true); err != nil {
		t.Fatalf("admin without grant: %v", err)
	}
	if err := s.Check(ctx, "archive", true); !errors.Is(err, ErrForbidden) {
		t.Fatalf("admin wrote to read-only source: %v", err)
	}
	if grants, err := s.Grants(ctx, admin.User.ID); err != nil || len(grants) != 2 || grants["files"] != "write" || grants["archive"] != "read" {
		t.Fatalf("admin grants: %v %v", grants, err)
	}
	_, token, err := s.CreateAccount(ctx, "reader", "user")
	if err != nil {
		t.Fatal(err)
	}
	reader, err := s.Activate(context.Background(), token, testPassword, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	readerCtx := actor(reader)
	if err := s.Check(readerCtx, "files", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("user without grant: %v", err)
	}
	initialGeneration, err := s.DerivedGeneration(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetGrant(ctx, reader.User.ID, "files", "write"); err != nil {
		t.Fatal(err)
	}
	bound, releaseScope := s.Bind(context.Background(), reader)
	defer releaseScope()
	release, err := s.Guard(bound, "files", true)
	if err != nil {
		t.Fatal(err)
	}
	started, finished := make(chan struct{}), make(chan error, 1)
	go func() { close(started); finished <- s.SetGrant(ctx, reader.User.ID, "files", "none") }()
	<-started
	select {
	case err := <-finished:
		t.Fatalf("revocation crossed active mutation: %v", err)
	default:
	}
	release()
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	select {
	case <-bound.Done():
	case <-time.After(time.Second):
		t.Fatal("active work was not cancelled")
	}
	if err := s.Check(readerCtx, "files", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("revoked grant: %v", err)
	}
	if err := s.SetGrant(ctx, reader.User.ID, "files", "read"); err != nil {
		t.Fatal(err)
	}
	if err := s.Check(readerCtx, "files", true); !errors.Is(err, ErrForbidden) {
		t.Fatalf("read grant allowed write: %v", err)
	}
	if err := s.SyncSources(ctx, []SourceBinding{{ID: "files", Root: "different-fixture-root"}}); err != nil {
		t.Fatal(err)
	}
	reboundGeneration, err := s.DerivedGeneration(ctx)
	if err != nil || reboundGeneration == initialGeneration {
		t.Fatalf("rebound root reused derived data: %v", err)
	}
	if err := s.Check(readerCtx, "files", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("new root inherited authority: %v", err)
	}
	if err := s.SyncSources(ctx, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.SyncSources(ctx, []SourceBinding{{ID: "files", Root: "different-fixture-root"}}); err != nil {
		t.Fatal(err)
	}
	reusedGeneration, err := s.DerivedGeneration(ctx)
	if err != nil || reusedGeneration == reboundGeneration {
		t.Fatalf("reused source ID inherited derived data: %v", err)
	}
}

func TestConcurrentAdminChangesPreserveUsableOwner(t *testing.T) {
	s, _, first := fixture(t)
	_, token, err := s.CreateAccount(actor(first), "second", "admin")
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.Activate(context.Background(), token, testPassword, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, session := range []Session{first, second} {
		wg.Add(1)
		go func(session Session) {
			defer wg.Done()
			results <- s.UpdateAccount(actor(session), session.User.ID, "user", false)
		}(session)
	}
	wg.Wait()
	close(results)
	var success, rejected int
	for err := range results {
		if err == nil {
			success++
		} else if errors.Is(err, ErrLastAdmin) {
			rejected++
		} else {
			t.Fatal(err)
		}
	}
	if success != 1 || rejected != 1 {
		t.Fatalf("demotions: success=%d rejected=%d", success, rejected)
	}
}
