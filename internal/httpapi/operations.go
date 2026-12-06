package httpapi

import (
	"context"
	"net/http"
	"time"

	"filecanvas/internal/files"
)

// Operations changes files in a source. Every change is checked against the
// source's read-only setting and confined to it by the library.
type Operations interface {
	CreateFolder(ctx context.Context, sourceID, dir, name string) (files.Entry, error)
	Move(ctx context.Context, sourceID, from, toDir, name string, expect *files.Expect) (files.Entry, error)
	Trash(ctx context.Context, sourceID, path string) (files.TrashItem, error)
	ListTrash(ctx context.Context, sourceID string) ([]files.TrashItem, error)
	Restore(ctx context.Context, sourceID, id, name string) (files.Entry, error)
	DeleteForever(ctx context.Context, sourceID, id string) error
}

const (
	maxOperationBodyBytes = 1 << 20
	// maxBatch bounds one request; the interface splits bigger selections.
	maxBatch = 1000
	// Deleting a large folder for good over a network share can take minutes.
	deleteDeadline = 15 * time.Minute
)

// itemError is one failed item in a batch, in the same shape as a request error.
type itemError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (s *server) itemError(r *http.Request, err error) *itemError {
	f := s.fileFailure(r, err)
	return &itemError{Code: f.code, Message: f.message}
}

func (s *server) createFolder(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Path string `json:"path"`
		Name string `json:"name"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	entry, err := s.Operations.CreateFolder(r.Context(), r.PathValue("id"), request.Path, request.Name)
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]files.Entry{"entry": entry})
}

// moveItems renames and moves items within one source. Each item succeeds or
// fails on its own; the response lists every outcome in request order.
func (s *server) moveItems(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Items []struct {
			Path   string        `json:"path"`
			To     string        `json:"to"`
			Name   string        `json:"name"`
			Expect *files.Expect `json:"expect"`
		} `json:"items"`
	}
	if !readOperation(w, r, &request) || !batchSize(w, len(request.Items)) {
		return
	}
	type result struct {
		Path  string       `json:"path"`
		Entry *files.Entry `json:"entry,omitempty"`
		Error *itemError   `json:"error,omitempty"`
	}
	results := make([]result, 0, len(request.Items))
	for _, item := range request.Items {
		entry, err := s.Operations.Move(r.Context(), r.PathValue("id"), item.Path, item.To, item.Name, item.Expect)
		if err != nil {
			results = append(results, result{Path: item.Path, Error: s.itemError(r, err)})
			continue
		}
		results = append(results, result{Path: item.Path, Entry: &entry})
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func (s *server) trashItems(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Paths []string `json:"paths"`
	}
	if !readOperation(w, r, &request) || !batchSize(w, len(request.Paths)) {
		return
	}
	type result struct {
		Path  string           `json:"path"`
		Item  *files.TrashItem `json:"item,omitempty"`
		Error *itemError       `json:"error,omitempty"`
	}
	results := make([]result, 0, len(request.Paths))
	for _, path := range request.Paths {
		item, err := s.Operations.Trash(r.Context(), r.PathValue("id"), path)
		if err != nil {
			results = append(results, result{Path: path, Error: s.itemError(r, err)})
			continue
		}
		results = append(results, result{Path: path, Item: &item})
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func (s *server) listTrash(w http.ResponseWriter, r *http.Request) {
	items, err := s.Operations.ListTrash(r.Context(), r.PathValue("id"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *server) restoreItems(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Items []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"items"`
	}
	if !readOperation(w, r, &request) || !batchSize(w, len(request.Items)) {
		return
	}
	type result struct {
		ID    string       `json:"id"`
		Entry *files.Entry `json:"entry,omitempty"`
		Error *itemError   `json:"error,omitempty"`
	}
	results := make([]result, 0, len(request.Items))
	for _, item := range request.Items {
		entry, err := s.Operations.Restore(r.Context(), r.PathValue("id"), item.ID, item.Name)
		if err != nil {
			results = append(results, result{ID: item.ID, Error: s.itemError(r, err)})
			continue
		}
		results = append(results, result{ID: item.ID, Entry: &entry})
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

// deleteForever removes selected recovery items. Cancellation stops further deletion.
func (s *server) deleteForever(w http.ResponseWriter, r *http.Request) {
	var request struct {
		IDs []string `json:"ids"`
		All bool     `json:"all"`
	}
	if !readOperation(w, r, &request) || !batchSize(w, len(request.IDs)) {
		return
	}
	ctx := r.Context()
	ids := request.IDs
	if request.All {
		items, err := s.Operations.ListTrash(ctx, r.PathValue("id"))
		if err != nil {
			s.writeFileError(w, r, err)
			return
		}
		ids = ids[:0]
		for _, item := range items {
			ids = append(ids, item.ID)
		}
	}
	type result struct {
		ID    string     `json:"id"`
		Error *itemError `json:"error,omitempty"`
	}
	results := make([]result, 0, len(ids))
	for _, id := range ids {
		var failure *itemError
		if err := s.Operations.DeleteForever(ctx, r.PathValue("id"), id); err != nil {
			failure = s.itemError(r, err)
		}
		results = append(results, result{ID: id, Error: failure})
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func batchSize(w http.ResponseWriter, n int) bool {
	if n > maxBatch {
		writeError(w, http.StatusRequestEntityTooLarge, "too_many_items", "Send at most 1000 items at a time.")
		return false
	}
	return true
}

func readOperation(w http.ResponseWriter, r *http.Request, into any) bool {
	return readJSONBody(w, r, into, maxOperationBodyBytes, bodyMessages{
		contentType: "Send the request as application/json.",
		tooLarge:    "Requests are limited to 1 MiB.",
		invalid:     "The request body isn't the JSON this endpoint expects.",
	})
}
