package boards_test

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"filecanvas/internal/boards"
	"filecanvas/internal/store"
)

func newStore(t *testing.T) *boards.Store {
	t.Helper()
	db, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "filecanvas.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return boards.NewStore(db)
}

func TestConcurrentUpdatesFromOneVersionHaveOneWinner(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	board, err := s.Create(ctx, "local", "Shared", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	const writers = 8
	var wg sync.WaitGroup
	results := make(chan error, writers)
	for i := range writers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := s.Update(ctx, "local", board.ID, 1, "Writer", json.RawMessage(`{"writer":`+string(rune('0'+i))+`}`))
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	wins, conflicts := 0, 0
	for err := range results {
		switch {
		case err == nil:
			wins++
		case errors.Is(err, boards.ErrVersionConflict):
			conflicts++
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if wins != 1 || conflicts != writers-1 {
		t.Fatalf("wins %d conflicts %d", wins, conflicts)
	}
}

func TestBoardDocumentSizeLimit(t *testing.T) {
	s := newStore(t)
	_, err := s.Create(context.Background(), "local", "Board", json.RawMessage(`{"a":"`+strings.Repeat("x", boards.MaxDocumentBytes)+`"}`))
	if !errors.Is(err, boards.ErrInvalidDocument) {
		t.Fatalf("oversized document was accepted: %v", err)
	}
}
