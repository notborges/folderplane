package local

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/files"
)

func TestOversizedDirectoryFailsInsteadOfTruncating(t *testing.T) {
	root := t.TempDir()
	browser, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer browser.Close()
	browser.maxEntries = 5
	for i := range 5 {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprint(i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := browser.ReadDirectory(context.Background(), ".", "", 2); err != nil {
		t.Fatalf("at the limit: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "5"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := browser.ReadDirectory(context.Background(), ".", "", 2); !errors.Is(err, files.ErrTooManyEntries) {
		t.Fatalf("over the limit: %v", err)
	}
}

func BenchmarkPagingLargeFolder(b *testing.B) {
	root := b.TempDir()
	for i := range 100_000 {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("item-%06d.txt", i)), nil, 0600); err != nil {
			b.Fatal(err)
		}
	}
	browser, err := Open(root)
	if err != nil {
		b.Fatal(err)
	}
	defer browser.Close()
	for b.Loop() {
		cursor, count := "", 0
		for {
			page, err := browser.ReadDirectory(context.Background(), ".", cursor, 5000)
			if err != nil {
				b.Fatal(err)
			}
			count += len(page.Entries)
			if page.NextCursor == nil {
				break
			}
			cursor = *page.NextCursor
		}
		if count != 100_000 {
			b.Fatalf("read %d entries", count)
		}
	}
}
