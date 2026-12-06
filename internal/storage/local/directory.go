// Package local browses a configured filesystem root. Every lookup is made
// through os.Root so path and symlink resolution stay within that boundary.
package local

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"filecanvas/internal/files"
)

// MaxEntries bounds the work for one directory read. Pages are cut from a
// sorted full listing, so an oversized directory fails explicitly instead of
// returning an incomplete or inconsistently ordered listing.
const MaxEntries = 200_000

type Browser struct {
	root       *os.Root
	maxEntries int

	mu        sync.Mutex
	snapshots map[string]snapshot
	now       func() time.Time
}

// A snapshot is a folder's sorted names, kept briefly so the pages after the
// first don't read and sort a huge folder again each time. It is only used
// while the folder's modification time is unchanged.
type snapshot struct {
	modTime time.Time
	taken   time.Time
	keys    []sortKey
}

const (
	snapshotLifetime = 15 * time.Second
	maxSnapshots     = 8
)

func Open(directory string) (*Browser, error) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" {
		return nil, errors.New("the local backend currently supports Linux and macOS")
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		return nil, err
	}
	return &Browser{root: root, maxEntries: MaxEntries, snapshots: map[string]snapshot{}, now: time.Now}, nil
}

func (b *Browser) Close() error { return b.root.Close() }

// HasMarker reports whether a regular file with this name exists at the root.
func (b *Browser) HasMarker(name string) bool {
	info, err := b.root.Stat(name)
	return err == nil && info.Mode().IsRegular()
}

// ReadDirectory returns up to limit entries following cursor. The cursor
// records the sort key of the last returned entry, so entries added or removed
// elsewhere in the folder do not shift later pages.
func (b *Browser) ReadDirectory(ctx context.Context, relativePath, cursor string, limit int) (files.Directory, error) {
	relativePath, err := validPath(relativePath)
	if err != nil {
		return files.Directory{}, err
	}
	after, err := decodeCursor(cursor)
	if err != nil {
		return files.Directory{}, err
	}
	limit = max(limit, 1)
	if err := ctx.Err(); err != nil {
		return files.Directory{}, err
	}
	info, err := b.root.Stat(relativePath)
	if err != nil {
		return files.Directory{}, classify(err)
	}
	if !info.IsDir() {
		return files.Directory{}, files.ErrNotDirectory
	}
	var keys []sortKey
	if after != nil {
		keys = b.snapshot(relativePath, info.ModTime())
	}
	if keys == nil {
		if keys, err = b.readKeys(relativePath); err != nil {
			return files.Directory{}, err
		}
		if len(keys) > limit {
			b.keep(relativePath, info.ModTime(), keys)
		}
	}
	start := 0
	if after != nil {
		start, _ = slices.BinarySearchFunc(keys, *after, compareKeys)
		if start < len(keys) && compareKeys(keys[start], *after) == 0 {
			start++
		}
	}
	end := min(start+limit, len(keys))
	result := files.Directory{Path: relativePath, Entries: make([]files.Entry, 0, end-start)}
	for _, key := range keys[start:end] {
		if err := ctx.Err(); err != nil {
			return files.Directory{}, err
		}
		childPath := path.Join(relativePath, key.name)
		info, err := b.root.Lstat(childPath)
		if errors.Is(err, fs.ErrNotExist) {
			continue // A concurrent rename or deletion is normal.
		}
		if err != nil {
			return files.Directory{}, classify(err)
		}
		result.Entries = append(result.Entries, files.Entry{
			Name: key.name, Path: childPath, Kind: kindOf(info.Mode()),
			Size: info.Size(), ModifiedAt: info.ModTime().UTC(),
		})
	}
	if end < len(keys) {
		next := keys[end-1].encode()
		result.NextCursor = &next
	}
	return result, nil
}

// readKeys reads and sorts a folder's names.
func (b *Browser) readKeys(relativePath string) ([]sortKey, error) {
	// The platform helper enforces a directory-only, nonblocking open. A
	// replacement with a FIFO after Stat must fail rather than hang a request.
	directory, err := openDirectory(b.root, relativePath)
	if err != nil {
		return nil, classify(err)
	}
	defer directory.Close()
	children, err := directory.ReadDir(b.maxEntries + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, classify(err)
	}
	if len(children) > b.maxEntries {
		return nil, files.ErrTooManyEntries
	}
	keys := make([]sortKey, 0, len(children))
	for _, child := range children {
		if relativePath == "." && isInternal(child.Name()) {
			continue
		}
		keys = append(keys, newSortKey(child.Type().IsDir(), child.Name()))
	}
	slices.SortFunc(keys, compareKeys)
	return keys, nil
}

func (b *Browser) snapshot(relativePath string, modTime time.Time) []sortKey {
	b.mu.Lock()
	defer b.mu.Unlock()
	kept, ok := b.snapshots[relativePath]
	if !ok || !kept.modTime.Equal(modTime) || b.now().Sub(kept.taken) > snapshotLifetime {
		return nil
	}
	return kept.keys
}

func (b *Browser) keep(relativePath string, modTime time.Time, keys []sortKey) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	for key, kept := range b.snapshots {
		if now.Sub(kept.taken) > snapshotLifetime {
			delete(b.snapshots, key)
		}
	}
	if len(b.snapshots) >= maxSnapshots {
		oldest := ""
		for key, kept := range b.snapshots {
			if oldest == "" || kept.taken.Before(b.snapshots[oldest].taken) {
				oldest = key
			}
		}
		delete(b.snapshots, oldest)
	}
	b.snapshots[relativePath] = snapshot{modTime: modTime, taken: now, keys: keys}
}

func kindOf(mode fs.FileMode) files.EntryKind {
	switch {
	case mode&fs.ModeSymlink != 0:
		return files.SymlinkKind
	case mode.IsDir():
		return files.DirectoryKind
	case mode.IsRegular():
		return files.FileKind
	}
	return files.OtherKind
}

// Directories sort first; names sort case-insensitively with a stable
// case-sensitive tie break. Symlinks to folders sort with files.
type sortKey struct {
	directory bool
	name      string
	folded    string // lower-cased once, not on every comparison
}

func newSortKey(directory bool, name string) sortKey {
	return sortKey{directory: directory, name: name, folded: strings.ToLower(name)}
}

func compareKeys(a, b sortKey) int {
	if a.directory != b.directory {
		if a.directory {
			return -1
		}
		return 1
	}
	if c := strings.Compare(a.folded, b.folded); c != 0 {
		return c
	}
	return strings.Compare(a.name, b.name)
}

// The cursor is opaque to clients. Raw name bytes are kept because Unix names
// need not be valid UTF-8.
func (k sortKey) encode() string {
	prefix := "f"
	if k.directory {
		prefix = "d"
	}
	return base64.RawURLEncoding.EncodeToString([]byte(prefix + k.name))
}

func decodeCursor(cursor string) (*sortKey, error) {
	if cursor == "" {
		return nil, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil || len(raw) < 2 || (raw[0] != 'd' && raw[0] != 'f') {
		return nil, files.ErrInvalidCursor
	}
	key := newSortKey(raw[0] == 'd', string(raw[1:]))
	return &key, nil
}

func validPath(relativePath string) (string, error) {
	if relativePath == "" {
		relativePath = "."
	}
	if !fs.ValidPath(relativePath) || strings.ContainsAny(relativePath, "\\\x00") {
		return "", files.ErrInvalidPath
	}
	if isInternal(relativePath) {
		return "", files.ErrNotFound
	}
	return relativePath, nil
}

// The HTTP layer must not receive operating-system errors containing real paths.
func classify(err error) error {
	if errors.Is(err, fs.ErrNotExist) {
		return files.ErrNotFound
	}
	return files.ErrAccessDenied
}
