package local

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"strings"
	"syscall"

	"filecanvas/internal/files"
)

// CreateFolder makes a new folder named name inside dir.
func (b *Browser) CreateFolder(ctx context.Context, dir, name string) (files.Entry, error) {
	dir, err := validPath(dir)
	if err != nil {
		return files.Entry{}, err
	}
	if err := files.CheckName(name); err != nil {
		return files.Entry{}, err
	}
	if err := b.requireFolder(dir); err != nil {
		return files.Entry{}, err
	}
	if err := ctx.Err(); err != nil {
		return files.Entry{}, err
	}
	target := path.Join(dir, name)
	if err := b.root.Mkdir(target, 0o777); err != nil {
		return files.Entry{}, classifyWrite(err)
	}
	return b.entry(target)
}

// Move renames from to name inside toDir, which may be its own folder (a
// rename) or another one in the same source. It never replaces an existing
// item. With expect, it refuses if from no longer matches it.
func (b *Browser) Move(ctx context.Context, from, toDir, name string, expect *files.Expect) (files.Entry, error) {
	from, err := itemPath(from)
	if err != nil {
		return files.Entry{}, err
	}
	toDir, err = validPath(toDir)
	if err != nil {
		return files.Entry{}, err
	}
	// Names that exist already may break today's rules; only new ones are checked.
	if name == "" {
		name = path.Base(from)
	} else if name != path.Base(from) {
		if err := files.CheckName(name); err != nil {
			return files.Entry{}, err
		}
	}
	info, err := b.root.Lstat(from)
	if err != nil {
		return files.Entry{}, classify(err)
	}
	if expect != nil && !matches(info, *expect) {
		return files.Entry{}, files.ErrChanged
	}
	if err := b.requireFolder(toDir); err != nil {
		if errors.Is(err, files.ErrNotFound) {
			return files.Entry{}, files.ErrNoParentFolder
		}
		return files.Entry{}, err
	}
	if info.IsDir() && (toDir == from || strings.HasPrefix(toDir+"/", from+"/")) {
		return files.Entry{}, files.ErrIntoItself
	}
	target := path.Join(toDir, name)
	if target == from {
		return b.entry(target)
	}
	if err := ctx.Err(); err != nil {
		return files.Entry{}, err
	}
	err = renameNoReplace(b.root, from, target)
	if errors.Is(err, fs.ErrExist) && path.Dir(from) == path.Dir(target) && strings.EqualFold(from, target) && b.sameItem(from, target) {
		// A change of case only, on a filesystem that ignores case: the
		// "existing" item is this one, so step through a temporary name.
		err = b.renameViaTemporary(from, target)
	}
	if err != nil {
		return files.Entry{}, classifyWrite(err)
	}
	return b.entry(target)
}

func (b *Browser) renameViaTemporary(from, target string) error {
	temporary := path.Join(path.Dir(from), files.ReservedPrefix+"rename-"+randomHex(6))
	if err := renameNoReplace(b.root, from, temporary); err != nil {
		return err
	}
	if err := renameNoReplace(b.root, temporary, target); err != nil {
		_ = renameNoReplace(b.root, temporary, from)
		return err
	}
	return nil
}

func (b *Browser) sameItem(a, c string) bool {
	first, err := b.root.Lstat(a)
	if err != nil {
		return false
	}
	second, err := b.root.Lstat(c)
	return err == nil && os.SameFile(first, second)
}

func (b *Browser) requireFolder(dir string) error {
	info, err := b.root.Stat(dir)
	if err != nil {
		return classify(err)
	}
	if !info.IsDir() {
		return files.ErrNotDirectory
	}
	return nil
}

func (b *Browser) entry(relativePath string) (files.Entry, error) {
	info, err := b.root.Lstat(relativePath)
	if err != nil {
		return files.Entry{}, classify(err)
	}
	return files.Entry{
		Name: path.Base(relativePath), Path: relativePath, Kind: kindOf(info.Mode()),
		Size: info.Size(), ModifiedAt: info.ModTime().UTC(),
	}, nil
}

// itemPath validates a path to an existing item that may be changed: never
// the source root itself.
func itemPath(relativePath string) (string, error) {
	relativePath, err := validPath(relativePath)
	if err != nil {
		return "", err
	}
	// The source root, and Folderplane's own files at its top such as the
	// mount marker, are never moved or trashed.
	if relativePath == "." || (path.Dir(relativePath) == "." && strings.HasPrefix(strings.ToLower(relativePath), files.ReservedPrefix)) {
		return "", files.ErrRootOperation
	}
	return relativePath, nil
}

// matches compares an item with how the client saw it. A folder's own time
// changes whenever its contents do, so folders are compared by kind alone.
func matches(info fs.FileInfo, expect files.Expect) bool {
	kind := kindOf(info.Mode())
	if kind != expect.Kind {
		return false
	}
	if kind == files.DirectoryKind {
		return true
	}
	if expect.Size != nil && *expect.Size != info.Size() {
		return false
	}
	return expect.ModifiedAt == nil || expect.ModifiedAt.Equal(info.ModTime())
}

// classifyWrite maps a failed change to the errors the API reports, never
// passing on an operating-system error with a real path in it.
func classifyWrite(err error) error {
	var known *files.NameError
	switch {
	case errors.As(err, &known):
		return err
	case errors.Is(err, fs.ErrExist), errors.Is(err, syscall.ENOTEMPTY):
		return files.ErrConflict
	case errors.Is(err, fs.ErrNotExist):
		return files.ErrNotFound
	case errors.Is(err, syscall.ENAMETOOLONG):
		return &files.NameError{Reason: "That name is too long for this source."}
	case errors.Is(err, syscall.EXDEV):
		return files.ErrCrossDevice
	case errors.Is(err, syscall.EINVAL):
		return files.ErrIntoItself
	case errors.Is(err, syscall.EROFS):
		return files.ErrReadOnly
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		return files.ErrNoSpace
	}
	return files.ErrAccessDenied
}
