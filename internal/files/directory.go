// Package files defines the source and directory contract shared by storage,
// previews and HTTP. It knows nothing about operating-system paths, HTTP, or
// the interface layout.
package files

import (
	"errors"
	"io"
	"time"
)

var (
	ErrInvalidPath       = errors.New("invalid relative path")
	ErrInvalidCursor     = errors.New("invalid listing cursor")
	ErrNotFound          = errors.New("item not found")
	ErrAccessDenied      = errors.New("item cannot be accessed")
	ErrNotDirectory      = errors.New("path is not a directory")
	ErrNotFile           = errors.New("path is not a regular file")
	ErrTooManyEntries    = errors.New("directory exceeds the entry safety limit")
	ErrSourceNotFound    = errors.New("source not found")
	ErrSourceUnavailable = errors.New("source unavailable")
	ErrSourceDisabled    = errors.New("source disabled")

	ErrReadOnly       = errors.New("source is read-only")
	ErrInvalidName    = errors.New("invalid file name")
	ErrConflict       = errors.New("an item with that name already exists")
	ErrIntoItself     = errors.New("a folder cannot move into itself")
	ErrCrossDevice    = errors.New("destination is on another filesystem")
	ErrChanged        = errors.New("item changed since it was last seen")
	ErrRootOperation  = errors.New("the source root cannot be changed")
	ErrTrashNotFound  = errors.New("trash item not found")
	ErrNoParentFolder = errors.New("destination folder does not exist")
	ErrNoSpace        = errors.New("not enough space on the source")
	ErrNotCopyable    = errors.New("item cannot be copied")
	ErrCancelled      = errors.New("operation cancelled")
)

type EntryKind string

const (
	DirectoryKind EntryKind = "directory"
	FileKind      EntryKind = "file"
	SymlinkKind   EntryKind = "symlink"
	OtherKind     EntryKind = "other"
)

// Path is a slash-separated name relative to the configured source, not a
// server path. Symlink targets are intentionally absent from the API contract.
type Entry struct {
	Name       string    `json:"name"`
	Path       string    `json:"path"`
	Kind       EntryKind `json:"kind"`
	Size       int64     `json:"size"`
	ModifiedAt time.Time `json:"modifiedAt"`
}

// Directory is one page of a listing. NextCursor is nil on the last page.
type Directory struct {
	Path       string  `json:"path"`
	Entries    []Entry `json:"entries"`
	NextCursor *string `json:"nextCursor"`
}

// File is an opened regular file. The caller owns Content and must close it.
type File struct {
	Content io.ReadSeekCloser
	Name    string
	Size    int64
	ModTime time.Time
}

type SourceStatus string

const (
	SourceOK          SourceStatus = "ok"
	SourceUnavailable SourceStatus = "unavailable"
	SourceDisabled    SourceStatus = "disabled"
)

// Byte counts are nil when the source is not available or the filesystem
// does not report them.
type Source struct {
	ID         string       `json:"id"`
	Name       string       `json:"name"`
	ReadOnly   bool         `json:"readOnly"`
	Status     SourceStatus `json:"status"`
	FreeBytes  *uint64      `json:"freeBytes"`
	TotalBytes *uint64      `json:"totalBytes"`
}
