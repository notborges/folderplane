package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"filecanvas/internal/files"
	"filecanvas/internal/operations"
)

// Jobs runs copies, and moves between sources, in the background.
type Jobs interface {
	Submit(context.Context, operations.Request) (operations.Snapshot, error)
	List(context.Context) ([]operations.Snapshot, error)
	Get(ctx context.Context, id string) (operations.Snapshot, error)
	Cancel(ctx context.Context, id string) (operations.Snapshot, error)
	Decide(ctx context.Context, id, conflictID string, choice operations.Decision, applyToAll bool) (operations.Snapshot, error)
	Dismiss(ctx context.Context, id string) error
}

type jobLocation struct {
	SourceID string `json:"sourceId"`
	Path     string `json:"path"`
}

type jobItem struct {
	From          jobLocation     `json:"from"`
	To            jobLocation     `json:"to"`
	Name          string          `json:"name"`
	Kind          files.EntryKind `json:"kind,omitempty"`
	Status        string          `json:"status"`
	Bytes         int64           `json:"bytes"`
	Done          int64           `json:"done"`
	Entry         *files.Entry    `json:"entry,omitempty"`
	SourceTrash   string          `json:"sourceTrash,omitempty"`
	ReplacedTrash string          `json:"replacedTrash,omitempty"`
	Error         *itemError      `json:"error,omitempty"`
}

type jobConflict struct {
	ID       string      `json:"id"`
	Item     int         `json:"item"`
	Existing files.Entry `json:"existing"`
	Incoming struct {
		Kind       files.EntryKind `json:"kind"`
		Size       int64           `json:"size"`
		ModifiedAt time.Time       `json:"modifiedAt"`
	} `json:"incoming"`
	CanReplace bool `json:"canReplace"`
	Remaining  int  `json:"remaining"`
}

type jobSpace struct {
	SourceID string `json:"sourceId"`
	Need     uint64 `json:"need"`
	Free     uint64 `json:"free"`
}

type jobSnapshot struct {
	ID         string       `json:"id"`
	Action     string       `json:"action"`
	State      string       `json:"state"`
	CreatedAt  time.Time    `json:"createdAt"`
	FinishedAt *time.Time   `json:"finishedAt,omitempty"`
	BytesTotal int64        `json:"bytesTotal"`
	BytesDone  int64        `json:"bytesDone"`
	Rate       float64      `json:"rate"`
	Current    int          `json:"current"`
	Items      []jobItem    `json:"items"`
	Conflict   *jobConflict `json:"conflict,omitempty"`
	Space      *jobSpace    `json:"space,omitempty"`
	Error      *itemError   `json:"error,omitempty"`
}

func (s *server) jobJSON(r *http.Request, snap operations.Snapshot) jobSnapshot {
	out := jobSnapshot{
		ID: snap.ID, Action: string(snap.Action), State: string(snap.State), CreatedAt: snap.CreatedAt, FinishedAt: snap.FinishedAt,
		BytesTotal: snap.BytesTotal, BytesDone: snap.BytesDone, Rate: snap.Rate, Current: snap.Current,
		Items: make([]jobItem, len(snap.Items)),
	}
	for i, item := range snap.Items {
		out.Items[i] = jobItem{
			From: jobLocation(item.From), To: jobLocation(item.To), Name: item.Name, Kind: item.Kind, Status: string(item.Status),
			Bytes: item.Bytes, Done: item.Done, Entry: item.Entry, SourceTrash: item.SourceTrash, ReplacedTrash: item.ReplacedTrash,
		}
		if item.Err != nil {
			out.Items[i].Error = s.itemError(r, item.Err)
		}
	}
	if c := snap.Conflict; c != nil {
		conflict := &jobConflict{ID: c.ID, Item: c.Item, Existing: c.Existing, CanReplace: c.CanReplace, Remaining: c.Remaining}
		conflict.Incoming.Kind, conflict.Incoming.Size, conflict.Incoming.ModifiedAt = c.Kind, c.Size, c.ModifiedAt
		out.Conflict = conflict
	}
	if snap.Space != nil {
		out.Space = &jobSpace{SourceID: snap.Space.SourceID, Need: snap.Space.Need, Free: snap.Space.Avail}
	}
	if snap.Err != nil {
		out.Error = s.itemError(r, snap.Err)
	}
	return out
}

// submitJob queues a copy or move. Items can come from and go to any
// sources; moves within one source become renames.
func (s *server) submitJob(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Action string `json:"action"`
		Items  []struct {
			From jobLocation `json:"from"`
			To   jobLocation `json:"to"`
			Name string      `json:"name"`
		} `json:"items"`
		KeepBoth bool `json:"keepBoth"`
	}
	if !readOperation(w, r, &request) || !batchSize(w, len(request.Items)) {
		return
	}
	if len(request.Items) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_body", "Send at least one item.")
		return
	}
	if request.Action != string(operations.Copy) && request.Action != string(operations.Move) {
		writeError(w, http.StatusBadRequest, "invalid_body", `"action" must be "copy" or "move".`)
		return
	}
	job := operations.Request{Action: operations.Action(request.Action), KeepBoth: request.KeepBoth}
	for _, item := range request.Items {
		job.Items = append(job.Items, operations.RequestItem{
			From: operations.Location(item.From), To: operations.Location(item.To), Name: item.Name,
		})
	}
	snap, err := s.Jobs.Submit(r.Context(), job)
	if err != nil {
		s.writeJobError(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/v1/operations/"+snap.ID)
	writeJSON(w, http.StatusAccepted, s.jobJSON(r, snap))
}

func (s *server) listJobs(w http.ResponseWriter, r *http.Request) {
	snaps, err := s.Jobs.List(r.Context())
	if err != nil {
		s.writeJobError(w, r, err)
		return
	}
	out := make([]jobSnapshot, len(snaps))
	for i, snap := range snaps {
		out[i] = s.jobJSON(r, snap)
	}
	writeJSON(w, http.StatusOK, map[string][]jobSnapshot{"operations": out})
}

func (s *server) getJob(w http.ResponseWriter, r *http.Request) {
	snap, err := s.Jobs.Get(r.Context(), r.PathValue("job"))
	if err != nil {
		s.writeJobError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, s.jobJSON(r, snap))
}

func (s *server) cancelJob(w http.ResponseWriter, r *http.Request) {
	snap, err := s.Jobs.Cancel(r.Context(), r.PathValue("job"))
	if err != nil {
		s.writeJobError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, s.jobJSON(r, snap))
}

// decideJob answers a job waiting on a name that's taken.
func (s *server) decideJob(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Conflict   string `json:"conflict"`
		Decision   string `json:"decision"`
		ApplyToAll bool   `json:"applyToAll"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	snap, err := s.Jobs.Decide(r.Context(), r.PathValue("job"), request.Conflict, operations.Decision(request.Decision), request.ApplyToAll)
	if err != nil {
		s.writeJobError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, s.jobJSON(r, snap))
}

func (s *server) dismissJob(w http.ResponseWriter, r *http.Request) {
	if err := s.Jobs.Dismiss(r.Context(), r.PathValue("job")); err != nil {
		s.writeJobError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) writeJobError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, operations.ErrNotFound):
		writeError(w, http.StatusNotFound, "operation_not_found", "This operation is no longer known to the server.")
	case errors.Is(err, operations.ErrQueueFull):
		w.Header().Set("Retry-After", "10")
		writeError(w, http.StatusServiceUnavailable, "operation_queue_full", "Too many copies are waiting; try again when some finish.")
	case errors.Is(err, operations.ErrNotWaiting):
		writeError(w, http.StatusConflict, "not_waiting", "This operation isn't waiting for that decision any more.")
	case errors.Is(err, operations.ErrNotFinished):
		writeError(w, http.StatusConflict, "not_finished", "This operation is still running.")
	default:
		s.writeFileError(w, r, err)
	}
}
