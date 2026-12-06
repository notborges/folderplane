// Package boards stores per-user board documents with optimistic concurrency.
// The document is owned by the interface; the server only checks its shape
// and size.
package boards

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	MaxDocumentBytes = 2 << 20
	MaxNameLength    = 80
)

var (
	ErrNotFound        = errors.New("board not found")
	ErrVersionConflict = errors.New("board was changed elsewhere")
	ErrInvalidName     = errors.New("board name must be 1 to 80 characters without control characters")
	ErrInvalidDocument = errors.New("board document must be a JSON object of at most 2 MiB")
)

type Summary struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Version   int64     `json:"version"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Board struct {
	Summary
	Document json.RawMessage `json:"document"`
}

type Store struct{ db *sql.DB }

func NewStore(db *sql.DB) *Store { return &Store{db: db} }

const timeFormat = time.RFC3339Nano

func (s *Store) List(ctx context.Context, owner string) ([]Summary, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, name, version, updated_at FROM boards WHERE owner_id = ? ORDER BY updated_at DESC, id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Summary{}
	for rows.Next() {
		var summary Summary
		var updated string
		if err := rows.Scan(&summary.ID, &summary.Name, &summary.Version, &updated); err != nil {
			return nil, err
		}
		if summary.UpdatedAt, err = time.Parse(timeFormat, updated); err != nil {
			return nil, err
		}
		result = append(result, summary)
	}
	return result, rows.Err()
}

func (s *Store) Get(ctx context.Context, owner, id string) (Board, error) {
	var board Board
	var updated, document string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, name, version, updated_at, document FROM boards WHERE owner_id = ? AND id = ?`, owner, id,
	).Scan(&board.ID, &board.Name, &board.Version, &updated, &document)
	if errors.Is(err, sql.ErrNoRows) {
		return Board{}, ErrNotFound
	}
	if err != nil {
		return Board{}, err
	}
	if board.UpdatedAt, err = time.Parse(timeFormat, updated); err != nil {
		return Board{}, err
	}
	board.Document = json.RawMessage(document)
	return board, nil
}

func (s *Store) Create(ctx context.Context, owner, name string, document json.RawMessage) (Board, error) {
	name, document, err := validate(name, document)
	if err != nil {
		return Board{}, err
	}
	now := time.Now().UTC()
	board := Board{Summary: Summary{ID: rand.Text(), Name: name, Version: 1, UpdatedAt: now}, Document: document}
	_, err = s.db.ExecContext(ctx,
		`INSERT INTO boards (id, owner_id, name, document, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		board.ID, owner, board.Name, string(document), board.Version, now.Format(timeFormat), now.Format(timeFormat))
	if err != nil {
		return Board{}, err
	}
	return board, nil
}

// Update replaces a board if its stored version still equals version. On a
// mismatch it returns the current board together with ErrVersionConflict so
// the caller can reconcile.
func (s *Store) Update(ctx context.Context, owner, id string, version int64, name string, document json.RawMessage) (Board, error) {
	name, document, err := validate(name, document)
	if err != nil {
		return Board{}, err
	}
	now := time.Now().UTC()
	// The version check and increment are one statement, so two writers can
	// never both succeed from the same starting version.
	result, err := s.db.ExecContext(ctx,
		`UPDATE boards SET name = ?, document = ?, version = version + 1, updated_at = ?
		 WHERE owner_id = ? AND id = ? AND version = ?`,
		name, string(document), now.Format(timeFormat), owner, id, version)
	if err != nil {
		return Board{}, err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return Board{}, err
	}
	if changed == 1 {
		return Board{Summary: Summary{ID: id, Name: name, Version: version + 1, UpdatedAt: now}, Document: document}, nil
	}
	current, err := s.Get(ctx, owner, id)
	if err != nil {
		return Board{}, err
	}
	return current, ErrVersionConflict
}

func (s *Store) Delete(ctx context.Context, owner, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM boards WHERE owner_id = ? AND id = ?`, owner, id)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil {
		return err
	} else if changed == 0 {
		return ErrNotFound
	}
	return nil
}

// validate trims the name and compacts the document so stored bytes do not
// depend on client formatting.
func validate(name string, document json.RawMessage) (string, json.RawMessage, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > MaxNameLength || strings.ContainsFunc(name, unicode.IsControl) {
		return "", nil, ErrInvalidName
	}
	if len(document) > MaxDocumentBytes {
		return "", nil, ErrInvalidDocument
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, document); err != nil || compacted.Len() == 0 || compacted.Bytes()[0] != '{' {
		return "", nil, ErrInvalidDocument
	}
	return name, compacted.Bytes(), nil
}
