package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"

	"filecanvas/internal/auth"
	"filecanvas/internal/boards"
)

func owner(r *http.Request) string { id, _ := auth.FromContext(r.Context()); return id.User.ID }

// The body limit leaves room for the name, version and JSON framing around
// a maximum-size document.
const maxBoardBodyBytes = boards.MaxDocumentBytes + 64<<10

type boardRequest struct {
	Name     string          `json:"name"`
	Document json.RawMessage `json:"document"`
	Version  *int64          `json:"version"`
}

func (s *server) listBoards(w http.ResponseWriter, r *http.Request) {
	list, err := s.Boards.List(r.Context(), owner(r))
	if err != nil {
		s.writeBoardError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"boards": list})
}

func (s *server) getBoard(w http.ResponseWriter, r *http.Request) {
	board, err := s.Boards.Get(r.Context(), owner(r), r.PathValue("id"))
	if err != nil {
		s.writeBoardError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, board)
}

func (s *server) createBoard(w http.ResponseWriter, r *http.Request) {
	request, ok := readBoardRequest(w, r)
	if !ok {
		return
	}
	board, err := s.Boards.Create(r.Context(), owner(r), request.Name, request.Document)
	if err != nil {
		s.writeBoardError(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/v1/boards/"+board.ID)
	writeJSON(w, http.StatusCreated, board)
}

func (s *server) updateBoard(w http.ResponseWriter, r *http.Request) {
	request, ok := readBoardRequest(w, r)
	if !ok {
		return
	}
	if request.Version == nil || *request.Version < 1 {
		writeError(w, http.StatusBadRequest, "invalid_version", "Send the version of the board being replaced.")
		return
	}
	board, err := s.Boards.Update(r.Context(), owner(r), r.PathValue("id"), *request.Version, request.Name, request.Document)
	if errors.Is(err, boards.ErrVersionConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":   errorBody{Code: "version_conflict", Message: "This board was changed elsewhere."},
			"current": board,
		})
		return
	}
	if err != nil {
		s.writeBoardError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, board)
}

func (s *server) deleteBoard(w http.ResponseWriter, r *http.Request) {
	if err := s.Boards.Delete(r.Context(), owner(r), r.PathValue("id")); err != nil {
		s.writeBoardError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func readBoardRequest(w http.ResponseWriter, r *http.Request) (boardRequest, bool) {
	var request boardRequest
	ok := readJSONBody(w, r, &request, maxBoardBodyBytes, bodyMessages{
		contentType: "Send the board as application/json.",
		tooLarge:    "Board documents are limited to 2 MiB.",
		invalid:     "Send a JSON object with name and document.",
	})
	return request, ok
}

func (s *server) writeBoardError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, boards.ErrNotFound):
		writeError(w, http.StatusNotFound, "board_not_found", "This board does not exist.")
	case errors.Is(err, boards.ErrInvalidName):
		writeError(w, http.StatusBadRequest, "invalid_name", "Board names must be 1 to 80 characters.")
	case errors.Is(err, boards.ErrInvalidDocument):
		writeError(w, http.StatusBadRequest, "invalid_document", "The board document must be a JSON object of at most 2 MiB.")
	default:
		s.logger.Error("board request failed", "method", r.Method, "route", r.Pattern, "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "Something went wrong on the server.")
	}
}
