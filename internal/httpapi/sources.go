package httpapi

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"path"
	"strconv"

	"filecanvas/internal/auth"
	"filecanvas/internal/files"
	"filecanvas/internal/indexer"
	"filecanvas/internal/preview"
	"filecanvas/internal/subtitles"
)

const (
	defaultPageSize = 1000
	maxPageSize     = 5000
)

func (s *server) listSources(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"sources": s.Library.Sources(r.Context())})
}

func (s *server) listEntries(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	limit, ok := intParam(query.Get("limit"), defaultPageSize, 1, maxPageSize)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_limit", "Limit must be a whole number from 1 to 5000.")
		return
	}
	directory, err := s.Library.ReadDirectory(r.Context(), r.PathValue("id"), query.Get("path"), query.Get("cursor"), limit)
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, directory)
}

// serveContent streams an opened regular file. ServeContent handles Range,
// HEAD and conditional requests. No write deadline applies: playback and
// large downloads can outlast any fixed limit.
func (s *server) serveContent(w http.ResponseWriter, r *http.Request) {
	file, err := s.Library.OpenFile(r.Context(), r.PathValue("id"), r.URL.Query().Get("path"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	defer file.Content.Close()
	contentType, disposition := contentPolicy(file.Name, r.URL.Query().Get("download") == "1")
	header := w.Header()
	header.Set("Content-Type", contentType)
	header.Set("Content-Disposition", contentDisposition(disposition, file.Name))
	header.Set("Content-Security-Policy", contentSecurityPolicy)
	header.Set("Cache-Control", "no-store")
	http.ServeContent(w, r, file.Name, file.ModTime, file.Content)
}

func (s *server) serveText(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	limit, ok := intParam(query.Get("limit"), preview.DefaultTextLimit, 1, preview.MaxTextLimit)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_limit", "Limit must be a whole number of bytes from 1 to 1048576.")
		return
	}
	offset := int64(0)
	if value := query.Get("offset"); value != "" {
		parsed, err := strconv.ParseInt(value, 10, 64)
		if err != nil || parsed < 0 {
			writeError(w, http.StatusBadRequest, "invalid_offset", "Offset must be a whole number of bytes, from 0.")
			return
		}
		offset = parsed
	}
	text, err := s.Previews.Text(r.Context(), r.PathValue("id"), query.Get("path"), offset, limit)
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, text)
}

func (s *server) serveImageDetails(w http.ResponseWriter, r *http.Request) {
	details, err := s.Previews.ImageDetails(r.Context(), r.PathValue("id"), r.URL.Query().Get("path"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, details)
}

// serveThumbnail serves a picture of an image or video, with storyboard=1
// a video's storyboard, or with seek=n part n of its seek preview.
func (s *server) serveThumbnail(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	if query.Has("seek") {
		part, ok := intParam(query.Get("seek"), -1, 0, 9)
		if !ok || part < 0 || query.Has("storyboard") {
			writeError(w, http.StatusBadRequest, "invalid_seek", "Seek must be a part number from 0 to 9, without storyboard.")
			return
		}
		s.serveImage(w, r, func(ctx context.Context, sourceID, path string, size int) (preview.Thumbnail, error) {
			return s.Previews.SeekPreview(ctx, sourceID, path, size, part)
		})
		return
	}
	switch query.Get("storyboard") {
	case "":
		s.serveImage(w, r, s.Previews.Thumbnail)
	case "1":
		s.serveImage(w, r, s.Previews.Storyboard)
	default:
		writeError(w, http.StatusBadRequest, "invalid_storyboard", "Storyboard must be 1 or absent.")
	}
}

func (s *server) listSubtitles(w http.ResponseWriter, r *http.Request) {
	found, err := subtitles.Find(r.Context(), s.Library, r.PathValue("id"), r.URL.Query().Get("path"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	if found == nil {
		found = []subtitles.Subtitle{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"subtitles": found})
}

func (s *server) serveVideo(w http.ResponseWriter, r *http.Request) {
	info, err := s.Previews.Video(r.Context(), r.PathValue("id"), r.URL.Query().Get("path"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *server) serveAudio(w http.ResponseWriter, r *http.Request) {
	metadata, err := s.Previews.Audio(r.Context(), r.PathValue("id"), r.URL.Query().Get("path"))
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, metadata)
}

func (s *server) serveArtwork(w http.ResponseWriter, r *http.Request) {
	s.serveImage(w, r, s.Previews.Artwork)
}

func (s *server) serveImage(w http.ResponseWriter, r *http.Request, load func(context.Context, string, string, int) (preview.Thumbnail, error)) {
	query := r.URL.Query()
	size, _ := intParam(query.Get("size"), 256, 0, 512)
	if size != 256 && size != 512 {
		writeError(w, http.StatusBadRequest, "invalid_size", "Size must be 256 or 512.")
		return
	}
	thumbnail, err := load(r.Context(), r.PathValue("id"), query.Get("path"), size)
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	header := w.Header()
	header.Set("Content-Type", thumbnail.Type)
	header.Set("Content-Security-Policy", contentSecurityPolicy)
	// Clients add a version parameter derived from modifiedAt, so a changed
	// file gets a new URL instead of waiting for this to expire.
	header.Set("Cache-Control", "no-store")
	http.ServeContent(w, r, "", thumbnail.ModTime, bytes.NewReader(thumbnail.Data))
}

// intParam parses an optional query value; empty means fallback.
func intParam(value string, fallback, minimum, maximum int) (int, bool) {
	if value == "" {
		return fallback, true
	}
	n, err := strconv.Atoi(value)
	if err != nil || n < minimum || n > maximum {
		return 0, false
	}
	return n, true
}

// writeFileError maps storage and preview errors to the API's error codes.
// Anything unexpected is logged and reported without detail, so OS errors
// and host paths never reach a response.
type failure struct {
	status        int
	code, message string
}

func (s *server) writeFileError(w http.ResponseWriter, r *http.Request, err error) {
	f := s.fileFailure(r, err)
	writeError(w, f.status, f.code, f.message)
}

// fileFailure is the status, code and message the API reports for an error
// from the library. Unknown errors are logged, never shown.
func (s *server) fileFailure(r *http.Request, err error) failure {
	var f failure
	var name *files.NameError
	var notCopyable *files.CopyError
	switch {
	case errors.Is(err, auth.ErrUnauthorized):
		f = failure{http.StatusUnauthorized, "sign_in_required", "Sign in to continue."}
	case errors.Is(err, auth.ErrNotFound):
		f = failure{http.StatusNotFound, "not_found", "This item is not available."}
	case errors.Is(err, auth.ErrForbidden):
		f = failure{http.StatusForbidden, "forbidden", "This action is not permitted."}
	case errors.Is(err, auth.ErrFresh):
		f = failure{http.StatusForbidden, "reauthentication_required", err.Error()}
	case errors.As(err, &name):
		f = failure{http.StatusBadRequest, "invalid_name", name.Reason}
	case errors.Is(err, files.ErrReadOnly):
		f = failure{http.StatusForbidden, "read_only", "This source is read-only."}
	case errors.Is(err, files.ErrConflict):
		f = failure{http.StatusConflict, "conflict", "An item with that name already exists."}
	case errors.Is(err, files.ErrIntoItself):
		f = failure{http.StatusBadRequest, "into_itself", "A folder can't be moved into itself."}
	case errors.Is(err, files.ErrCrossDevice):
		f = failure{http.StatusUnprocessableEntity, "cross_device", "The destination is on another disk; copy it instead."}
	case errors.Is(err, files.ErrChanged):
		f = failure{http.StatusPreconditionFailed, "changed", "This item has changed since."}
	case errors.Is(err, files.ErrRootOperation):
		f = failure{http.StatusBadRequest, "root", "The top of a source can't be changed."}
	case errors.Is(err, files.ErrTrashNotFound):
		f = failure{http.StatusNotFound, "trash_item_not_found", "This item is no longer in the trash."}
	case errors.Is(err, files.ErrNoParentFolder):
		f = failure{http.StatusNotFound, "destination_not_found", "The destination folder no longer exists."}
	case errors.As(err, &notCopyable):
		f = failure{http.StatusUnprocessableEntity, "not_copyable", "“" + path.Base(notCopyable.Path) + "” can't be copied: " + notCopyable.Reason}
	case errors.Is(err, files.ErrCancelled):
		f = failure{http.StatusServiceUnavailable, "cancelled", "Cancelled."}
	case errors.Is(err, files.ErrNoSpace):
		f = failure{http.StatusInsufficientStorage, "no_space", "There isn't enough space on this source."}
	case errors.Is(err, files.ErrSourceNotFound):
		f = failure{http.StatusNotFound, "source_not_found", "This source is not configured."}
	case errors.Is(err, files.ErrSourceDisabled):
		f = failure{http.StatusForbidden, "source_disabled", "This source is turned off in the server configuration."}
	case errors.Is(err, files.ErrSourceUnavailable):
		f = failure{http.StatusServiceUnavailable, "source_unavailable", "This source is offline or not mounted."}
	case errors.Is(err, files.ErrInvalidPath):
		f = failure{http.StatusBadRequest, "invalid_path", "Use a path relative to the source."}
	case errors.Is(err, files.ErrInvalidCursor):
		f = failure{http.StatusBadRequest, "invalid_cursor", "This listing cursor is not valid."}
	case errors.Is(err, files.ErrNotFound):
		f = failure{http.StatusNotFound, "not_found", "This item no longer exists."}
	case errors.Is(err, files.ErrNotDirectory):
		f = failure{http.StatusBadRequest, "not_directory", "This item is not a folder."}
	case errors.Is(err, files.ErrNotFile):
		f = failure{http.StatusBadRequest, "not_file", "This item is not a regular file."}
	case errors.Is(err, files.ErrAccessDenied):
		f = failure{http.StatusForbidden, "access_denied", "This item cannot be accessed."}
	case errors.Is(err, files.ErrTooManyEntries):
		f = failure{http.StatusUnprocessableEntity, "directory_too_large", "This folder has more entries than the server will list."}
	case errors.Is(err, preview.ErrNotText):
		f = failure{http.StatusUnprocessableEntity, "not_text", "This file does not look like text."}
	case errors.Is(err, preview.ErrTooLarge):
		f = failure{http.StatusUnprocessableEntity, "too_large", "This file is too large to preview."}
	case errors.Is(err, preview.ErrUnsupportedType), errors.Is(err, subtitles.ErrNotVideo):
		f = failure{http.StatusUnsupportedMediaType, "unsupported_type", "No preview is available for this file type."}
	case errors.Is(err, preview.ErrInvalidImage):
		f = failure{http.StatusUnprocessableEntity, "invalid_image", "This image could not be decoded."}
	case errors.Is(err, preview.ErrInvalidAudio):
		f = failure{http.StatusUnprocessableEntity, "invalid_audio", "Audio metadata could not be read."}
	case errors.Is(err, preview.ErrInvalidVideo):
		f = failure{http.StatusUnprocessableEntity, "invalid_video", "This video could not be read."}
	case errors.Is(err, preview.ErrNoSuchPart):
		f = failure{http.StatusNotFound, "no_such_part", "This video's seek preview has fewer parts."}
	case errors.Is(err, preview.ErrNoArtwork):
		f = failure{http.StatusNotFound, "no_artwork", "This audio file has no supported embedded artwork."}
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		f = failure{http.StatusServiceUnavailable, "cancelled", "The request was cancelled."}
	default:
		s.logger.Error("request failed", "method", r.Method, "route", r.Pattern, "error", err)
		f = failure{http.StatusInternalServerError, "internal_error", "Something went wrong on the server."}
	}
	return f
}

func (s *server) indexStatus(w http.ResponseWriter, r *http.Request) {
	if err := s.Auth.RequireAdmin(r.Context()); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	type response struct {
		Enabled bool `json:"enabled"`
		*indexer.Status
	}
	if s.Index == nil {
		writeJSON(w, http.StatusOK, response{})
		return
	}
	status, err := s.Index.Status(r.Context())
	if err != nil {
		s.writeFileError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, response{Enabled: true, Status: &status})
}
