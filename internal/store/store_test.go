package store_test

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"

	"filecanvas/internal/boards"
	"filecanvas/internal/store"
)

func TestReopeningPreservesSavedBoards(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "filecanvas.db")
	db, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	created, err := boards.NewStore(db).Create(ctx, "local", "Saved", json.RawMessage(`{"note":"keep"}`))
	db.Close()
	if err != nil {
		t.Fatal(err)
	}
	db, err = store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	got, err := boards.NewStore(db).Get(ctx, "local", created.ID)
	if err != nil || got.Version != created.Version || string(got.Document) != `{"note":"keep"}` {
		t.Fatalf("saved board changed across restart: %+v %v", got, err)
	}
}
