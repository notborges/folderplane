package local

import (
	"context"
	"path"

	"filecanvas/internal/files"
)

// OpenFile opens a regular file for reading. Symlinks are followed only while
// they resolve inside the root; the returned handle is checked again after
// opening so a swap between Stat and open cannot hand out a special file.
func (b *Browser) OpenFile(ctx context.Context, relativePath string) (files.File, error) {
	relativePath, err := validPath(relativePath)
	if err != nil {
		return files.File{}, err
	}
	if err := ctx.Err(); err != nil {
		return files.File{}, err
	}
	info, err := b.root.Stat(relativePath)
	if err != nil {
		return files.File{}, classify(err)
	}
	if !info.Mode().IsRegular() {
		return files.File{}, files.ErrNotFile
	}
	file, err := openForReading(b.root, relativePath)
	if err != nil {
		return files.File{}, classify(err)
	}
	info, err = file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		return files.File{}, files.ErrNotFile
	}
	return files.File{
		Content: file, Name: path.Base(relativePath),
		Size: info.Size(), ModTime: info.ModTime().UTC(),
	}, nil
}
