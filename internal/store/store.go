// Package store opens the application's SQLite databases and applies their
// numbered schema migrations: filecanvas.db for app state, and index.db for
// what the worker learned about source files, which can be deleted and
// rebuilt. Neither holds source files.
package store

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var appMigrations embed.FS

//go:embed index_migrations/*.sql
var indexMigrations embed.FS

// Open opens or creates the app database at path.
func Open(ctx context.Context, path string) (*sql.DB, error) {
	return open(ctx, path, appMigrations, "migrations")
}

// OpenIndex opens or creates the index database at path.
func OpenIndex(ctx context.Context, path string) (*sql.DB, error) {
	return open(ctx, path, indexMigrations, "index_migrations")
}

// open brings the database's schema up to date. WAL lets readers proceed
// during a write; immediate transactions take the write lock up front so
// concurrent writers wait instead of failing mid-way.
func open(ctx context.Context, path string, migrations fs.FS, directory string) (*sql.DB, error) {
	if strings.ContainsRune(path, '?') {
		return nil, errors.New("database path must not contain '?'")
	}
	if err := prepareDatabase(path); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	if err := migrate(ctx, db, migrations, directory); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

// Migration files are named NNNN_description.sql and applied once each, in
// order, inside a transaction together with their bookkeeping row.
func migrate(ctx context.Context, db *sql.DB, migrations fs.FS, directory string) error {
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version INTEGER PRIMARY KEY,
		applied_at TEXT NOT NULL
	)`); err != nil {
		return fmt.Errorf("create migrations table: %w", err)
	}
	names, err := fs.Glob(migrations, directory+"/*.sql")
	if err != nil {
		return err
	}
	for _, name := range names { // Glob returns names sorted.
		base := strings.TrimPrefix(name, directory+"/")
		number, _, _ := strings.Cut(base, "_")
		version, err := strconv.Atoi(number)
		if err != nil {
			return fmt.Errorf("migration %s: name must start with a number", base)
		}
		script, err := fs.ReadFile(migrations, name)
		if err != nil {
			return err
		}
		if err := apply(ctx, db, version, string(script)); err != nil {
			return fmt.Errorf("migration %s: %w", base, err)
		}
	}
	return nil
}

func apply(ctx context.Context, db *sql.DB, version int, script string) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var applied int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM schema_migrations WHERE version = ?`, version).Scan(&applied); err != nil {
		return err
	}
	if applied > 0 {
		return nil
	}
	if _, err := tx.ExecContext(ctx, script); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`,
		version, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return err
	}
	return tx.Commit()
}
