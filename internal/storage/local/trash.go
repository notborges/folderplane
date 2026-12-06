package local

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"filecanvas/internal/files"
)

// TrashFolder sits at a source's root. Trashing is a rename into it, so it's
// instant at any size and never leaves the source's filesystem. Each item
// gets a folder named by its id holding it under its own name, and a
// <id>.json beside that folder recording where it came from, so the trash
// still restores if the app's data directory is lost.
const TrashFolder = files.ReservedPrefix + "trash"

var trashID = regexp.MustCompile(`^[0-9]{8}T[0-9]{6}-[0-9a-f]{8}$`)

type trashRecord struct {
	Path      string          `json:"path"`
	Kind      files.EntryKind `json:"kind"`
	Size      int64           `json:"size"`
	TrashedAt time.Time       `json:"trashedAt"`
}

// Trash moves an item into the source's trash.
func (b *Browser) Trash(ctx context.Context, relativePath string) (files.TrashItem, error) {
	relativePath, err := itemPath(relativePath)
	if err != nil {
		return files.TrashItem{}, err
	}
	info, err := b.root.Lstat(relativePath)
	if err != nil {
		return files.TrashItem{}, classify(err)
	}
	if err := ctx.Err(); err != nil {
		return files.TrashItem{}, err
	}
	if err := b.ensureInternal(TrashFolder); err != nil {
		return files.TrashItem{}, err
	}
	now := time.Now().UTC()
	id := now.Format("20060102T150405") + "-" + randomHex(4)
	record := trashRecord{Path: relativePath, Kind: kindOf(info.Mode()), Size: info.Size(), TrashedAt: now}
	if record.Kind == files.DirectoryKind {
		record.Size = 0
	}
	holder := path.Join(TrashFolder, id)
	if err := b.root.Mkdir(holder, 0o700); err != nil {
		return files.TrashItem{}, classifyWrite(err)
	}
	encoded, _ := json.Marshal(record)
	if err := b.writeNew(holder+".json", encoded); err != nil {
		_ = b.root.Remove(holder)
		return files.TrashItem{}, classifyWrite(err)
	}
	if err := renameNoReplace(b.root, relativePath, path.Join(holder, path.Base(relativePath))); err != nil {
		_ = b.root.Remove(holder + ".json")
		_ = b.root.Remove(holder)
		return files.TrashItem{}, classifyWrite(err)
	}
	return record.item(id), nil
}

// ListTrash returns what's in the trash, most recently trashed first.
// Leftovers of an interrupted trashing are skipped.
func (b *Browser) ListTrash(ctx context.Context) ([]files.TrashItem, error) {
	directory, err := openDirectory(b.root, TrashFolder)
	if errors.Is(err, fs.ErrNotExist) {
		return []files.TrashItem{}, nil
	}
	if err != nil {
		return nil, classify(err)
	}
	defer directory.Close()
	names, err := directory.Readdirnames(b.maxEntries + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, classify(err)
	}
	items := []files.TrashItem{}
	for _, name := range names {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		id, ok := strings.CutSuffix(name, ".json")
		if !ok || !trashID.MatchString(id) {
			continue
		}
		record, err := b.readRecord(id)
		if err != nil {
			continue
		}
		if _, err := b.root.Lstat(path.Join(TrashFolder, id, path.Base(record.Path))); err != nil {
			continue
		}
		items = append(items, record.item(id))
	}
	slices.SortFunc(items, func(a, c files.TrashItem) int { return c.TrashedAt.Compare(a.TrashedAt) })
	return items, nil
}

// Restore puts a trashed item back where it was, or under name in that
// folder when given. The folder is made again if it has gone since. It
// never replaces an item now at that place.
func (b *Browser) Restore(ctx context.Context, id, name string) (files.Entry, error) {
	record, err := b.trashed(id)
	if err != nil {
		return files.Entry{}, err
	}
	original := path.Base(record.Path)
	if name == "" {
		name = original
	} else if err := files.CheckName(name); err != nil {
		return files.Entry{}, err
	}
	dir := path.Dir(record.Path)
	if err := ctx.Err(); err != nil {
		return files.Entry{}, err
	}
	if err := b.root.MkdirAll(dir, 0o777); err != nil {
		return files.Entry{}, classifyWrite(err)
	}
	target := path.Join(dir, name)
	if err := renameNoReplace(b.root, path.Join(TrashFolder, id, original), target); err != nil {
		return files.Entry{}, classifyWrite(err)
	}
	_ = b.root.Remove(path.Join(TrashFolder, id+".json"))
	_ = b.root.Remove(path.Join(TrashFolder, id))
	return b.entry(target)
}

// DeleteForever removes a trashed item for good.
func (b *Browser) DeleteForever(ctx context.Context, id string) error {
	if _, err := b.trashed(id); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := removeTree(ctx, b.root, path.Join(TrashFolder, id)); err != nil {
		return classifyWrite(err)
	}
	if err := mutate(ctx, func() error { return b.root.Remove(path.Join(TrashFolder, id+".json")) }); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return classifyWrite(err)
	}
	return nil
}

func (b *Browser) trashed(id string) (trashRecord, error) {
	if !trashID.MatchString(id) {
		return trashRecord{}, files.ErrTrashNotFound
	}
	record, err := b.readRecord(id)
	if err != nil {
		return trashRecord{}, files.ErrTrashNotFound
	}
	return record, nil
}

func (b *Browser) readRecord(id string) (trashRecord, error) {
	file, err := openForReading(b.root, path.Join(TrashFolder, id+".json"))
	if err != nil {
		return trashRecord{}, err
	}
	defer file.Close()
	var record trashRecord
	if err := json.NewDecoder(io.LimitReader(file, 64<<10)).Decode(&record); err != nil {
		return trashRecord{}, err
	}
	// The record is stored in the source, where anyone with access to the
	// share could edit it: its path must still be an ordinary item path.
	if _, err := itemPath(record.Path); err != nil || isInternal(record.Path) {
		return trashRecord{}, files.ErrInvalidPath
	}
	return record, nil
}

// ensureInternal makes one of Folderplane's own folders at the source root if
// needed, and refuses one that is a symlink or not a folder.
func (b *Browser) ensureInternal(name string) error {
	if err := b.root.Mkdir(name, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return classifyWrite(err)
	}
	info, err := b.root.Lstat(name)
	if err != nil {
		return classify(err)
	}
	if !info.IsDir() {
		return files.ErrAccessDenied
	}
	return nil
}

func (b *Browser) writeNew(name string, data []byte) error {
	file, err := b.root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	// The record must be on disk before the item moves, or a crash could
	// leave an item in the trash with nothing saying where it came from.
	if _, err := file.Write(data); err == nil {
		err = file.Sync()
	}
	if err != nil {
		file.Close()
		_ = b.root.Remove(name)
		return err
	}
	return file.Close()
}

func (r trashRecord) item(id string) files.TrashItem {
	return files.TrashItem{ID: id, Name: path.Base(r.Path), Path: r.Path, Kind: r.Kind, Size: r.Size, TrashedAt: r.TrashedAt}
}

// isInternal reports whether a valid relative path is the trash or the copy
// stage, or inside one. Reads and ordinary changes treat them as absent; only
// the trash and copy calls reach them.
func isInternal(relativePath string) bool {
	first, _, _ := strings.Cut(relativePath, "/")
	return strings.EqualFold(first, TrashFolder) || strings.EqualFold(first, StageFolder)
}
