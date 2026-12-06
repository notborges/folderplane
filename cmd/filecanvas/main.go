// Folderplane is assembled here. Feature packages never read process environment
// or create global services; their dependencies are passed in explicitly.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"filecanvas/internal/access"
	"filecanvas/internal/auth"
	"filecanvas/internal/boards"
	"filecanvas/internal/config"
	"filecanvas/internal/httpapi"
	"filecanvas/internal/index"
	"filecanvas/internal/indexer"
	"filecanvas/internal/operations"
	"filecanvas/internal/preview"
	"filecanvas/internal/sources"
	"filecanvas/internal/state"
	"filecanvas/internal/store"
	"filecanvas/internal/transport"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "users" {
		if err := accountCommand(os.Args[2:]); err != nil {
			slog.Error("account command failed", "error", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		if err := healthCommand(os.Args[2:]); err != nil {
			os.Exit(1)
		}
		return
	}
	if err := run(); err != nil {
		slog.Error("Folderplane stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	configPath := flag.String("config", os.Getenv("FILECANVAS_CONFIG"), "YAML configuration file")
	root := flag.String("root", os.Getenv("FILECANVAS_ROOT"), "shortcut: expose one directory read-only as source \"files\" with default settings")
	webDir := flag.String("web-dir", envOr("FILECANVAS_WEB_DIR", "web/dist"), "built interface directory; absent assets enable API-only mode")
	flag.Parse()
	cfg, err := loadConfig(*configPath, *root)
	if err != nil {
		return err
	}
	logger := slog.Default()

	unlock, err := state.Lock(cfg.DataDir)
	if err != nil {
		return err
	}
	defer unlock()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, err := store.Open(ctx, filepath.Join(cfg.DataDir, "filecanvas.db"))
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()
	key, err := state.ReadKey(cfg.AuthKeyFile)
	if err != nil {
		return err
	}
	accounts, err := auth.New(ctx, db, key)
	if err != nil {
		return err
	}
	defer accounts.Close()
	bindings := make([]auth.SourceBinding, 0, len(cfg.Sources))
	for _, source := range cfg.Sources {
		root := source.Path
		if real, err := filepath.EvalSymlinks(root); err == nil {
			root = real
		}
		bindings = append(bindings, auth.SourceBinding{ID: source.ID, Root: root, ReadOnly: source.ReadOnly})
	}
	if err := accounts.SyncSources(ctx, bindings); err != nil {
		return err
	}
	generation, err := accounts.DerivedGeneration(ctx)
	if err != nil {
		return err
	}
	derivedDir := filepath.Join(cfg.DataDir, "derived", generation)
	if err := os.MkdirAll(derivedDir, 0o700); err != nil {
		return err
	}
	library := sources.Open(cfg.Sources, logger)
	defer library.Close()
	// Copies run in this process only, so anything staged is from one a
	// restart interrupted.
	library.CleanStages()
	guarded := access.NewSources(library, accounts)
	jobs := operations.New(guarded)
	defer jobs.Close()
	// What the worker learns lives apart from app state: deleting index.db
	// and the thumbnails folder only costs the time to rebuild them.
	indexDB, err := store.OpenIndex(ctx, filepath.Join(derivedDir, "index.db"))
	if err != nil {
		return fmt.Errorf("open index: %w", err)
	}
	defer indexDB.Close()
	idx := index.New(indexDB)
	previews, err := preview.New(ctx, library, preview.Options{
		CacheDirectory: filepath.Join(derivedDir, "thumbnails"),
		Tools:          findTools(),
		Index:          idx,
		Logger:         logger,
	})
	if err != nil {
		return err
	}
	defer previews.Close()

	var worker *indexer.Indexer
	if cfg.Index.Enabled {
		worker = indexer.New(library, previews, idx, cfg.Index.Interval, logger)
		workerCtx, stopWorker := context.WithCancel(ctx)
		stopped := make(chan struct{})
		go func() {
			defer close(stopped)
			worker.Run(workerCtx)
		}()
		// Runs before the deferred closes above: the worker stops first.
		defer func() {
			stopWorker()
			<-stopped
		}()
	}

	var webFS fs.FS
	if info, err := os.Stat(filepath.Join(*webDir, "index.html")); err == nil && info.Mode().IsRegular() {
		webFS = os.DirFS(*webDir)
	}
	handler := httpapi.New(
		httpapi.Services{Auth: accounts, SourceStatus: library, Library: guarded, Previews: access.NewPreviews(previews, accounts), Boards: boards.NewStore(db), Index: indexStatus(worker), Operations: guarded, Jobs: access.NewJobs(jobs, accounts)},
		httpapi.Options{Transport: cfg.Transport, AllowedHosts: cfg.AllowedHosts, WebFS: webFS, Logger: logger},
	)
	// No ReadTimeout or WriteTimeout: either would cut off long media streams
	// and downloads. Routes set their own deadlines instead.
	server := &http.Server{
		Addr:              cfg.Listen,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	result := make(chan error, 1)
	go func() {
		if cfg.Transport.NativeTLS() {
			server.TLSConfig = transport.StrictTLS()
			result <- server.ListenAndServeTLS(cfg.Transport.Certificate, cfg.Transport.Key)
		} else {
			result <- server.ListenAndServe()
		}
	}()
	writable := 0
	for _, source := range cfg.Sources {
		if !source.ReadOnly {
			writable++
		}
	}
	logger.Info("Folderplane listening", "address", cfg.Listen, "sources", len(cfg.Sources), "writable", writable)
	if cfg.Transport.InsecureNetwork() {
		logger.Warn("this backend listener uses HTTP: protect its network from traffic interception")
	}
	select {
	case err := <-result:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	}
}

func loadConfig(configPath, root string) (config.Config, error) {
	switch {
	case configPath != "" && root != "":
		return config.Config{}, errors.New("use either --config (FILECANVAS_CONFIG) or --root (FILECANVAS_ROOT), not both")
	case configPath != "":
		return config.Load(configPath)
	case root != "":
		workingDirectory, err := os.Getwd()
		if err != nil {
			return config.Config{}, err
		}
		return config.ForRoot(root, workingDirectory)
	}
	return config.Config{}, errors.New("set --config to a YAML file, or --root to a directory")
}

// indexStatus keeps a nil *Indexer from becoming a non-nil interface.
func indexStatus(worker *indexer.Indexer) httpapi.IndexStatus {
	if worker == nil {
		return nil
	}
	return worker
}

// findTools looks for FFmpeg on PATH. Without it the server still runs, with
// JPEG thumbnails and no video pictures.
func findTools() preview.Tools {
	var tools preview.Tools
	tools.FFmpeg, _ = exec.LookPath("ffmpeg")
	tools.FFprobe, _ = exec.LookPath("ffprobe")
	return tools
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
