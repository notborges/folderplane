// Package preview produces bounded representations of source files: decoded
// text, audio and video details, and cached pictures. Source bytes arrive
// through the opener, so previews inherit the storage layer's confinement;
// FFmpeg gets the opened file, never a path. Writes go to the derivative
// cache under the data directory.
package preview

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"

	"filecanvas/internal/files"
)

var (
	ErrNotText         = errors.New("file does not look like text")
	ErrTooLarge        = errors.New("file exceeds the preview limit")
	ErrUnsupportedType = errors.New("file type has no preview")
	ErrInvalidImage    = errors.New("image could not be decoded")
	ErrInvalidAudio    = errors.New("audio metadata could not be read")
	ErrNoArtwork       = errors.New("no embedded JPEG or PNG artwork")
)

type Opener interface {
	OpenFile(ctx context.Context, sourceID, path string) (files.File, error)
}

type Service struct {
	files    Opener
	cache    *os.Root
	format   imageFormat
	tools    *tools
	index    Index
	failures *failureMemo
	logger   *slog.Logger
	// Each kind of work waits for its own slots, so a folder of new videos
	// doesn't hold up photos, and scrubbing doesn't wait behind posters.
	slots           chan struct{}
	probeSlots      chan struct{}
	posterSlots     chan struct{}
	storyboardSlots chan struct{}
	// Work done ahead of time has slots of its own, one per preparer in the
	// worker, so it never holds up what someone is waiting for.
	backgroundSlots chan struct{}
}

// An image decode can need several hundred MiB. Audio parsing shares the
// same concurrency limit because its metadata blocks can also be large.
const maxConcurrentPreviews = 2

// Each FFmpeg run decodes on several threads and reads from what may be a
// network share.
const (
	maxConcurrentProbes      = 4
	maxConcurrentPosters     = 2
	maxConcurrentStoryboards = 2
)

type Options struct {
	CacheDirectory string
	Tools          Tools
	Index          Index // optional
	Logger         *slog.Logger
}

// New opens (creating if needed) the thumbnail cache directory and checks
// what the FFmpeg tools can do.
func New(ctx context.Context, opener Opener, options Options) (*Service, error) {
	if err := os.MkdirAll(options.CacheDirectory, 0o700); err != nil {
		return nil, fmt.Errorf("create thumbnail cache: %w", err)
	}
	cache, err := os.OpenRoot(options.CacheDirectory)
	if err != nil {
		return nil, fmt.Errorf("open thumbnail cache: %w", err)
	}
	tools := detectTools(ctx, options.Tools, options.Logger)
	var index Index = noIndex{}
	if options.Index != nil {
		index = options.Index
	}
	format := jpegFormat
	if tools.webp {
		format = webpFormat
	}
	options.Logger.Info("previews ready", "format", format.name,
		"video_frames", tools.ffmpeg != "", "video_details", tools.ffprobe != "", "hdr_tonemap", tools.tonemap)
	return &Service{
		files: opener, cache: cache, format: format, tools: tools,
		index: index, failures: newFailureMemo(), logger: options.Logger,
		slots:           make(chan struct{}, maxConcurrentPreviews),
		probeSlots:      make(chan struct{}, maxConcurrentProbes),
		posterSlots:     make(chan struct{}, maxConcurrentPosters),
		storyboardSlots: make(chan struct{}, maxConcurrentStoryboards),
		backgroundSlots: make(chan struct{}, 2),
	}, nil
}

func (s *Service) Close() error { return s.cache.Close() }

func acquire(ctx context.Context, slots chan struct{}) error {
	select {
	case slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func release(slots chan struct{}) { <-slots }
