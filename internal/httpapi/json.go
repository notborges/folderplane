package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"
)

type bodyMessages struct {
	contentType string
	tooLarge    string
	invalid     string
}

// readJSONBody shares the transport checks for board and file-operation writes.
// Requiring JSON also prevents cross-site HTML forms from submitting changes.
func readJSONBody(w http.ResponseWriter, r *http.Request, into any, limit int64, messages bodyMessages) bool {
	if mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mediaType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", messages.contentType)
		return false
	}
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(bodyReadDeadline))
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(into)
	if err == nil && decoder.Decode(&struct{}{}) != io.EOF {
		err = errors.New("unexpected data after the JSON object")
	}
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large", messages.tooLarge)
		} else {
			writeError(w, http.StatusBadRequest, "invalid_body", messages.invalid)
		}
		return false
	}
	return true
}
