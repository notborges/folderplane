// Package operations runs copy and move jobs. Same-source moves use a rename;
// copies and cross-source moves stage each item before publishing it without
// overwriting. Cross-source moves trash the original after publishing its copy.
// Jobs live in memory; a restart ends them and removes abandoned stages.
package operations

import (
	"context"
	"errors"
	"time"

	"filecanvas/internal/files"
)

// Storage is what jobs need from the sources. Every disk access goes through it.
type Storage interface {
	Writable(ctx context.Context, sourceID string) error
	PlanCopy(ctx context.Context, sourceID, path string) (files.CopyPlan, error)
	Unchanged(ctx context.Context, sourceID string, plan files.CopyPlan) (bool, error)
	StageCopy(ctx context.Context, fromSource string, plan files.CopyPlan, toSource string, progress func(int64)) (files.Stage, error)
	PublishStage(ctx context.Context, sourceID string, stage files.Stage, dir, name string) (files.Entry, error)
	DiscardStage(sourceID string, stage files.Stage)
	Lookup(ctx context.Context, sourceID, dir, name string) (*files.Entry, error)
	Names(ctx context.Context, sourceID, dir string) ([]string, error)
	Free(ctx context.Context, sourceID string) (uint64, error)
	Move(ctx context.Context, sourceID, from, toDir, name string, expect *files.Expect) (files.Entry, error)
	Trash(ctx context.Context, sourceID, path string) (files.TrashItem, error)
}

type Action string

const (
	Copy Action = "copy"
	Move Action = "move"
)

type State string

const (
	Queued    State = "queued"
	Running   State = "running"
	Waiting   State = "waiting" // for a decision about a name that's taken
	Done      State = "done"
	Cancelled State = "cancelled"
	Failed    State = "failed"
)

func (s State) Finished() bool { return s == Done || s == Cancelled || s == Failed }

type ItemStatus string

const (
	ItemPending   ItemStatus = "pending"
	ItemCopying   ItemStatus = "copying"
	ItemDone      ItemStatus = "done"
	ItemSkipped   ItemStatus = "skipped"
	ItemFailed    ItemStatus = "failed"
	ItemCancelled ItemStatus = "cancelled"
	// ItemKept is a move whose copy is in place but whose original was left
	// where it was: it changed during the copy, or couldn't be trashed.
	ItemKept ItemStatus = "kept"
)

type Decision string

const (
	KeepBoth Decision = "keep_both"
	Skip     Decision = "skip"
	Replace  Decision = "replace"
	Stop     Decision = "stop"
)

// Location is a folder or item in a source.
type Location struct {
	SourceID string `json:"sourceId"`
	Path     string `json:"path"`
}

type Request struct {
	Context   context.Context
	OwnerID   string
	SessionID string
	Action    Action
	Items     []RequestItem
	// KeepBoth numbers a taken name instead of asking, as duplicating does.
	KeepBoth bool
}

type RequestItem struct {
	From Location
	To   Location // the destination folder
	Name string   // the new item's name; the original's when empty
}

// Item is one requested item and what has happened to it.
type Item struct {
	From          Location
	To            Location
	Name          string // where it lands, or would
	Kind          files.EntryKind
	Status        ItemStatus
	Bytes, Done   int64
	Entry         *files.Entry
	SourceTrash   string // the original's trash id after a move
	ReplacedTrash string // the trash id of an item it replaced
	Err           error
}

// Conflict is a taken name the job is waiting on.
type Conflict struct {
	ID         string
	Item       int
	Existing   files.Entry
	Kind       files.EntryKind
	Size       int64
	ModifiedAt time.Time
	CanReplace bool
	Remaining  int // items after this one that could still collide
}

// Space describes a job refused because a destination is too small.
type Space struct {
	SourceID    string
	Need, Avail uint64
}

type Snapshot struct {
	OwnerID    string
	SessionID  string
	ID         string
	Action     Action
	State      State
	CreatedAt  time.Time
	FinishedAt *time.Time
	Items      []Item
	BytesTotal int64
	BytesDone  int64
	Rate       float64 // bytes per second, recent
	Current    int     // the item in progress, or -1
	Conflict   *Conflict
	Space      *Space
	Err        error
}

var (
	ErrNotFound    = errors.New("operation not found")
	ErrQueueFull   = errors.New("too many operations are queued")
	ErrNotWaiting  = errors.New("the operation isn't waiting for that decision")
	ErrNotFinished = errors.New("the operation is still running")
)
