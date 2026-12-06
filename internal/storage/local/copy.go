package local

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"regexp"
	"strings"

	"filecanvas/internal/files"
)

// StageFolder sits at a source's root and holds copies being made into that
// source. A copy is written there in full under a private name and only then
// renamed into place, so a half-copied file never appears under its real
// name, and finishing is a rename on the same filesystem. Like the trash, it
// is invisible to listings, reads and ordinary changes.
const StageFolder = files.ReservedPrefix + "stage"

// MaxCopyEntries bounds how many files and folders one copied item may hold,
// so measuring a huge tree can't exhaust memory.
const MaxCopyEntries = 200_000

// copyChunk is how much is copied between checks for cancellation. Copying
// through io.LimitedReader keeps the kernel's copy_file_range path, which
// lets an SMB server copy within itself instead of over the network.
const copyChunk = 8 << 20

var stageID = regexp.MustCompile(`^[0-9a-f]{16}$`)

// PlanCopy measures an item for copying. Symlinks and special files inside
// it are refused rather than followed or skipped: following could copy
// something outside what was chosen, and skipping would make a copy that
// silently differs from the original.
func (b *Browser) PlanCopy(ctx context.Context, relativePath string) (files.CopyPlan, error) {
	relativePath, err := itemPath(relativePath)
	if err != nil {
		return files.CopyPlan{}, err
	}
	plan := files.CopyPlan{Path: relativePath}
	var walk func(rel string) error
	walk = func(rel string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		full := path.Join(relativePath, rel)
		info, err := b.root.Lstat(full)
		if err != nil {
			return classify(err)
		}
		entry := files.CopyEntry{Path: rel, Kind: kindOf(info.Mode()), ModifiedAt: info.ModTime().UTC()}
		switch {
		case info.Mode().IsRegular():
			entry.Size = info.Size()
			plan.Bytes += info.Size()
		case info.IsDir():
		case info.Mode()&fs.ModeSymlink != 0:
			return &files.CopyError{Path: full, Reason: "it's a symbolic link, and links aren't copied yet."}
		default:
			return &files.CopyError{Path: full, Reason: "it isn't a regular file or folder."}
		}
		if len(plan.Entries) >= MaxCopyEntries {
			return files.ErrTooManyEntries
		}
		plan.Entries = append(plan.Entries, entry)
		if !info.IsDir() {
			return nil
		}
		directory, err := openDirectory(b.root, full)
		if err != nil {
			return classify(err)
		}
		names, err := directory.Readdirnames(-1)
		directory.Close()
		if err != nil {
			return classify(err)
		}
		for _, name := range names {
			if err := walk(path.Join(rel, name)); err != nil {
				return err
			}
		}
		return nil
	}
	if err := walk("."); err != nil {
		return files.CopyPlan{}, err
	}
	plan.Kind = plan.Entries[0].Kind
	return plan, nil
}

// Unchanged reports whether the item still matches its plan: the same
// files and folders, with the same sizes and times.
func (b *Browser) Unchanged(ctx context.Context, plan files.CopyPlan) (bool, error) {
	now, err := b.PlanCopy(ctx, plan.Path)
	if errors.Is(err, files.ErrNotFound) || errors.Is(err, files.ErrNotCopyable) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if len(now.Entries) != len(plan.Entries) {
		return false, nil
	}
	seen := make(map[string]files.CopyEntry, len(plan.Entries))
	for _, entry := range plan.Entries {
		seen[entry.Path] = entry
	}
	for _, entry := range now.Entries {
		before, ok := seen[entry.Path]
		if !ok || before.Kind != entry.Kind || before.Size != entry.Size || (entry.Kind == files.FileKind && !before.ModifiedAt.Equal(entry.ModifiedAt)) {
			return false, nil
		}
	}
	return true, nil
}

// StageCopy copies a planned item from src into a private stage on dst,
// reporting bytes as they're copied. A file that changes while it's being
// read fails the copy with ErrChanged. On any failure the stage is removed.
func StageCopy(ctx context.Context, src *Browser, plan files.CopyPlan, dst *Browser, progress func(int64)) (files.Stage, error) {
	if err := dst.ensureInternal(StageFolder); err != nil {
		return files.Stage{}, err
	}
	stage := files.Stage{ID: randomHex(8), Kind: plan.Kind}
	slot := path.Join(StageFolder, stage.ID)
	if err := dst.root.Mkdir(slot, 0o700); err != nil {
		return files.Stage{}, classifyWrite(err)
	}
	payload := path.Join(slot, "item")
	if err := copyEntries(ctx, src, plan, dst, payload, progress); err != nil {
		_ = dst.root.RemoveAll(slot)
		return files.Stage{}, err
	}
	return stage, nil
}

func copyEntries(ctx context.Context, src *Browser, plan files.CopyPlan, dst *Browser, payload string, progress func(int64)) error {
	var folders []files.CopyEntry
	for _, entry := range plan.Entries {
		if err := ctx.Err(); err != nil {
			return files.ErrCancelled
		}
		target := path.Join(payload, entry.Path)
		if entry.Kind == files.DirectoryKind {
			if err := dst.root.Mkdir(target, 0o777); err != nil {
				return classifyWrite(err)
			}
			folders = append(folders, entry)
			continue
		}
		if err := copyFile(ctx, src, path.Join(plan.Path, entry.Path), entry, dst, target, progress); err != nil {
			return err
		}
	}
	// Folder times last, deepest first: adding to a folder changes its time.
	for i := len(folders) - 1; i >= 0; i-- {
		_ = dst.root.Chtimes(path.Join(payload, folders[i].Path), folders[i].ModifiedAt, folders[i].ModifiedAt)
	}
	return nil
}

func copyFile(ctx context.Context, src *Browser, from string, entry files.CopyEntry, dst *Browser, target string, progress func(int64)) error {
	in, err := openForReading(src.root, from)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return files.ErrChanged
		}
		return classify(err)
	}
	defer in.Close()
	if !sameAsPlanned(in, entry) {
		return files.ErrChanged
	}
	out, err := dst.root.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
	if err != nil {
		return classifyWrite(err)
	}
	written, err := copyChunks(ctx, out, in, progress)
	if err == nil && written != entry.Size {
		err = files.ErrChanged
	}
	if err == nil && !sameAsPlanned(in, entry) {
		err = files.ErrChanged
	}
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		if errors.Is(err, files.ErrChanged) || errors.Is(err, files.ErrCancelled) {
			return err
		}
		return classifyWrite(err)
	}
	_ = dst.root.Chtimes(target, entry.ModifiedAt, entry.ModifiedAt)
	return nil
}

func copyChunks(ctx context.Context, out *os.File, in *os.File, progress func(int64)) (int64, error) {
	var total int64
	for {
		if ctx.Err() != nil {
			return total, files.ErrCancelled
		}
		n, err := io.Copy(out, io.LimitReader(in, copyChunk))
		total += n
		if n > 0 {
			progress(n)
		}
		if err != nil {
			return total, err
		}
		if n < copyChunk {
			return total, nil
		}
	}
}

func sameAsPlanned(file *os.File, entry files.CopyEntry) bool {
	info, err := file.Stat()
	return err == nil && info.Mode().IsRegular() && info.Size() == entry.Size && info.ModTime().Equal(entry.ModifiedAt)
}

// PublishStage gives a staged copy its name in toDir, never replacing an
// existing item. A file is published by hard link where the filesystem
// allows, which refuses an existing name in one step even on SMB shares
// whose rename can't; otherwise, and for folders, by the no-replace rename.
func (b *Browser) PublishStage(ctx context.Context, stage files.Stage, toDir, name string) (files.Entry, error) {
	if !stageID.MatchString(stage.ID) {
		return files.Entry{}, files.ErrNotFound
	}
	toDir, err := validPath(toDir)
	if err != nil {
		return files.Entry{}, err
	}
	if err := checkLeaf(name); err != nil {
		return files.Entry{}, err
	}
	if err := b.requireFolder(toDir); err != nil {
		if errors.Is(err, files.ErrNotFound) {
			return files.Entry{}, files.ErrNoParentFolder
		}
		return files.Entry{}, err
	}
	if err := ctx.Err(); err != nil {
		return files.Entry{}, files.ErrCancelled
	}
	slot := path.Join(StageFolder, stage.ID)
	staged := path.Join(slot, "item")
	target := path.Join(toDir, name)
	published := false
	if stage.Kind == files.FileKind {
		switch err := b.root.Link(staged, target); {
		case err == nil:
			published = true
		case errors.Is(err, fs.ErrExist):
			return files.Entry{}, files.ErrConflict
		}
	}
	if !published {
		if err := renameNoReplace(b.root, staged, target); err != nil {
			return files.Entry{}, classifyWrite(err)
		}
	}
	_ = b.root.RemoveAll(slot)
	return b.entry(target)
}

// DiscardStage removes a staged copy that won't be published.
func (b *Browser) DiscardStage(stage files.Stage) {
	if stageID.MatchString(stage.ID) {
		_ = b.root.RemoveAll(path.Join(StageFolder, stage.ID))
	}
}

// CleanStages removes every staged copy. Copies run in this process only, so
// at startup anything left in the stage is from a copy that was interrupted.
func (b *Browser) CleanStages() error {
	info, err := b.root.Lstat(StageFolder)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil || !info.IsDir() {
		return files.ErrAccessDenied
	}
	return b.root.RemoveAll(StageFolder)
}

// Lookup returns the item named name in dir, or nil if there's none.
func (b *Browser) Lookup(ctx context.Context, dir, name string) (*files.Entry, error) {
	dir, err := validPath(dir)
	if err != nil {
		return nil, err
	}
	if err := checkLeaf(name); err != nil {
		return nil, err
	}
	entry, err := b.entry(path.Join(dir, name))
	if errors.Is(err, files.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &entry, nil
}

// Names lists the names in dir, for choosing a free one.
func (b *Browser) Names(ctx context.Context, dir string) ([]string, error) {
	dir, err := validPath(dir)
	if err != nil {
		return nil, err
	}
	directory, err := openDirectory(b.root, dir)
	if err != nil {
		return nil, classify(err)
	}
	defer directory.Close()
	names, err := directory.Readdirnames(b.maxEntries + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, classify(err)
	}
	return names, nil
}

// checkLeaf accepts a single name that may be published: an existing item's
// own name may break today's rules, so only what would escape the folder or
// collide with Folderplane's own items is refused here.
func checkLeaf(name string) error {
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00") || len(name) > files.MaxNameBytes {
		return files.ErrInvalidName
	}
	if strings.HasPrefix(strings.ToLower(name), files.ReservedPrefix) {
		return &files.NameError{Reason: "Names starting with “" + files.ReservedPrefix + "” are kept for Folderplane."}
	}
	return nil
}
