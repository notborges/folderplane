// Package httpapi translates HTTP requests into calls on the source library,
// preview service and board store. It owns transport validation, response
// headers and error responses; it never touches the disk itself.
package httpapi

import (
	"context"
	"encoding/json"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"filecanvas/internal/auth"
	"filecanvas/internal/boards"
	"filecanvas/internal/files"
	"filecanvas/internal/indexer"
	"filecanvas/internal/preview"
	"filecanvas/internal/transport"
)

type Library interface {
	Sources(ctx context.Context) []files.Source
	ReadDirectory(ctx context.Context, sourceID, path, cursor string, limit int) (files.Directory, error)
	OpenFile(ctx context.Context, sourceID, path string) (files.File, error)
}

type Previews interface {
	Text(ctx context.Context, sourceID, path string, offset int64, limit int) (preview.Text, error)
	ImageDetails(ctx context.Context, sourceID, path string) (preview.ImageDetails, error)
	Thumbnail(ctx context.Context, sourceID, path string, size int) (preview.Thumbnail, error)
	Audio(ctx context.Context, sourceID, path string) (preview.AudioMetadata, error)
	Artwork(ctx context.Context, sourceID, path string, size int) (preview.Thumbnail, error)
	Video(ctx context.Context, sourceID, path string) (preview.VideoInfo, error)
	Storyboard(ctx context.Context, sourceID, path string, size int) (preview.Thumbnail, error)
	SeekPreview(ctx context.Context, sourceID, path string, size, part int) (preview.Thumbnail, error)
}

type Boards interface {
	List(ctx context.Context, owner string) ([]boards.Summary, error)
	Get(ctx context.Context, owner, id string) (boards.Board, error)
	Create(ctx context.Context, owner, name string, document json.RawMessage) (boards.Board, error)
	Update(ctx context.Context, owner, id string, version int64, name string, document json.RawMessage) (boards.Board, error)
	Delete(ctx context.Context, owner, id string) error
}

// IndexStatus reports the background worker's progress.
type IndexStatus interface {
	Status(ctx context.Context) (indexer.Status, error)
}

type Services struct {
	SourceStatus interface {
		Sources(context.Context) []files.Source
	}
	Auth     *auth.Service
	Library  Library
	Previews Previews
	Boards   Boards
	Index    IndexStatus // nil when the worker is turned off
	// Operations is nil when the server is built without file changes.
	Operations Operations
	// Jobs is nil when the server is built without copying.
	Jobs Jobs
}

type Options struct {
	Transport    transport.Config
	AllowedHosts []string
	WebFS        fs.FS
	Logger       *slog.Logger
}

// Write deadlines are per route because the server has no global
// WriteTimeout: media streams and large downloads may legitimately run for
// hours, while JSON responses should finish quickly.
const (
	jsonDeadline      = 30 * time.Second
	thumbnailDeadline = 60 * time.Second
	bodyReadDeadline  = 15 * time.Second
)

type server struct {
	Services
	logger    *slog.Logger
	transport transport.Config
}

func New(services Services, options Options) http.Handler {
	s := &server{Services: services, logger: options.Logger, transport: options.Transport}
	if s.logger == nil {
		s.logger = slog.Default()
	}
	mux := http.NewServeMux()
	api := http.NewServeMux()
	mux.Handle("/api/v1/", s.authenticated(api))
	mux.HandleFunc("GET /api/v1/auth/context", s.authContext)
	mux.HandleFunc("POST /api/v1/auth/{action}", s.authAction)
	mux.HandleFunc("POST /api/v1/auth/factor/{action}", s.factorAction)
	api.HandleFunc("POST /api/v1/account/password", s.changePassword)
	api.HandleFunc("GET /api/v1/account/sessions", s.listSessions)
	api.HandleFunc("POST /api/v1/account/activity", s.sessionActivity)
	api.HandleFunc("DELETE /api/v1/account/sessions/{id}", s.revokeSession)
	s.adminRoutes(api)
	if options.WebFS != nil {
		mux.HandleFunc("/", webHandler(options.WebFS))
	}
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	api.HandleFunc("GET /api/v1/sources", withDeadline(jsonDeadline, s.listSources))
	api.HandleFunc("GET /api/v1/sources/{id}/entries", withDeadline(jsonDeadline, s.listEntries))
	api.HandleFunc("GET /api/v1/sources/{id}/content", s.serveContent)
	api.HandleFunc("GET /api/v1/sources/{id}/text", withDeadline(jsonDeadline, s.serveText))
	api.HandleFunc("GET /api/v1/sources/{id}/image", withDeadline(jsonDeadline, s.serveImageDetails))
	api.HandleFunc("GET /api/v1/sources/{id}/thumbnail", withPreviewDeadline(thumbnailDeadline, s.serveThumbnail))
	api.HandleFunc("GET /api/v1/sources/{id}/video", withPreviewDeadline(jsonDeadline, s.serveVideo))
	api.HandleFunc("GET /api/v1/sources/{id}/subtitles", withDeadline(jsonDeadline, s.listSubtitles))
	api.HandleFunc("GET /api/v1/sources/{id}/audio", withPreviewDeadline(jsonDeadline, s.serveAudio))
	api.HandleFunc("GET /api/v1/sources/{id}/artwork", withPreviewDeadline(thumbnailDeadline, s.serveArtwork))
	if s.Operations != nil {
		api.HandleFunc("POST /api/v1/sources/{id}/folders", withDeadline(jsonDeadline, s.createFolder))
		api.HandleFunc("POST /api/v1/sources/{id}/move", withDeadline(jsonDeadline, s.moveItems))
		api.HandleFunc("POST /api/v1/sources/{id}/trash", withDeadline(jsonDeadline, s.trashItems))
		api.HandleFunc("GET /api/v1/sources/{id}/trash", withDeadline(jsonDeadline, s.listTrash))
		api.HandleFunc("POST /api/v1/sources/{id}/trash/restore", withDeadline(jsonDeadline, s.restoreItems))
		api.HandleFunc("POST /api/v1/sources/{id}/trash/delete", withDeadline(deleteDeadline, s.deleteForever))
	}
	if s.Jobs != nil {
		api.HandleFunc("POST /api/v1/operations", withDeadline(jsonDeadline, s.submitJob))
		api.HandleFunc("GET /api/v1/operations", withDeadline(jsonDeadline, s.listJobs))
		api.HandleFunc("GET /api/v1/operations/{job}", withDeadline(jsonDeadline, s.getJob))
		api.HandleFunc("POST /api/v1/operations/{job}/cancel", withDeadline(jsonDeadline, s.cancelJob))
		api.HandleFunc("POST /api/v1/operations/{job}/decide", withDeadline(jsonDeadline, s.decideJob))
		api.HandleFunc("DELETE /api/v1/operations/{job}", withDeadline(jsonDeadline, s.dismissJob))
	}
	api.HandleFunc("GET /api/v1/index", withDeadline(jsonDeadline, s.indexStatus))
	api.HandleFunc("GET /api/v1/boards", withDeadline(jsonDeadline, s.listBoards))
	api.HandleFunc("POST /api/v1/boards", withDeadline(jsonDeadline, s.createBoard))
	api.HandleFunc("GET /api/v1/boards/{id}", withDeadline(jsonDeadline, s.getBoard))
	api.HandleFunc("PUT /api/v1/boards/{id}", withDeadline(jsonDeadline, s.updateBoard))
	api.HandleFunc("DELETE /api/v1/boards/{id}", withDeadline(jsonDeadline, s.deleteBoard))

	// Browsers mark cross-site requests with Sec-Fetch-Site or Origin; those
	// are refused for every unsafe method. Requests without either header
	// (curl, scripts) pass, which is why this complements, not replaces,
	// authentication once it exists.
	crossOrigin := http.NewCrossOriginProtection()
	crossOrigin.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusForbidden, "cross_origin_rejected", "Cross-origin requests cannot change data.")
	}))
	protected := crossOrigin.Handler(mux)

	allowed := make(map[string]bool)
	for _, host := range options.AllowedHosts {
		allowed[strings.ToLower(host)] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		// The allowlist reduces DNS-rebinding exposure; it is not identity.
		host := r.Host
		if name, _, err := net.SplitHostPort(host); err == nil {
			host = name
		}
		host = strings.Trim(strings.ToLower(host), "[]")
		if !allowed[host] {
			writeError(w, http.StatusForbidden, "host_not_allowed", "This hostname is not configured.")
			return
		}
		protected.ServeHTTP(w, r)
	})
}

func withDeadline(d time.Duration, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Recorders and some wrappers do not support deadlines; that only
		// matters for real connections, which do.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(d))
		next(w, r)
	}
}

func withPreviewDeadline(d time.Duration, next http.HandlerFunc) http.HandlerFunc {
	return withDeadline(d, func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), d)
		defer cancel()
		next(w, r.WithContext(ctx))
	})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]errorBody{"error": {Code: code, Message: message}})
}
