package store

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"
)

func TestRollingSessionMigrationPreservesOnlyLiveSignIns(t *testing.T) {
	ctx := context.Background()
	previous := fstest.MapFS{}
	for _, name := range []string{"migrations/0001_boards.sql", "migrations/0002_accounts.sql"} {
		data, err := fs.ReadFile(appMigrations, name)
		if err != nil {
			t.Fatal(err)
		}
		previous[name] = &fstest.MapFile{Data: data}
	}
	path := filepath.Join(t.TempDir(), "legacy.db")
	db, err := open(ctx, path, previous, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now().Unix()
	for _, row := range []struct {
		id, kind       string
		active, expiry int64
	}{
		{"live", "full", now - 60, now + 3600},
		{"idle-expired", "full", now - 1801, now + 3600},
		{"absolute-expired", "full", now - 60, now - 1},
		{"partial", "mfa", now - 60, now + 240},
	} {
		if _, err := db.Exec(`INSERT INTO sessions(id,digest,kind,origin,csrf,created_at,active_at,expires_at) VALUES(?,?,?,'https://files.invalid','fixture',?,?,?)`, row.id, []byte(row.id), row.kind, now-3600, row.active, row.expiry); err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate(ctx, db, appMigrations, "migrations"); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM sessions`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("expired sign-ins survived migration: count=%d, %v", count, err)
	}
	var expiry int64
	var rolling bool
	if err := db.QueryRow(`SELECT expires_at,rolling FROM sessions WHERE id='live'`).Scan(&expiry, &rolling); err != nil || !rolling || expiry != now-60+604800 {
		t.Fatalf("live sign-in not upgraded: %v", err)
	}
	if err := db.QueryRow(`SELECT expires_at,rolling FROM sessions WHERE id='partial'`).Scan(&expiry, &rolling); err != nil || rolling || expiry != now+240 {
		t.Fatalf("partial sign-in deadline changed: %v", err)
	}
	if err := migrate(ctx, db, appMigrations, "migrations"); err != nil {
		t.Fatalf("reopening the database reapplied migration: %v", err)
	}
}
