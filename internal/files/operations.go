package files

import "time"

// Expect describes an item as the client last saw it. An operation given one
// refuses to act if the item has changed since, so an undo never moves or
// restores something other than what was done.
type Expect struct {
	Kind       EntryKind  `json:"kind"`
	Size       *int64     `json:"size,omitempty"`
	ModifiedAt *time.Time `json:"modifiedAt,omitempty"`
}

// TrashItem is something moved to a source's trash, restorable to Path.
type TrashItem struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Path      string    `json:"path"` // where it was, relative to the source
	Kind      EntryKind `json:"kind"`
	Size      int64     `json:"size"`
	TrashedAt time.Time `json:"trashedAt"`
}

// CopyEntry is one item inside something being copied, relative to it: "."
// for the item itself, then its folders before what they contain.
type CopyEntry struct {
	Path       string
	Kind       EntryKind
	Size       int64
	ModifiedAt time.Time
}

// CopyPlan is what copying an item involves, measured before any byte moves:
// the totals a progress bar needs, and a snapshot to tell later whether the
// original changed while it was being copied.
type CopyPlan struct {
	Path    string // the item, relative to its source
	Kind    EntryKind
	Bytes   int64
	Entries []CopyEntry
}

// Stage is a finished copy waiting, hidden, on the destination source until
// it's given its name.
type Stage struct {
	ID   string
	Kind EntryKind
}
