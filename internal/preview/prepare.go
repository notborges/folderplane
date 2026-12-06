package preview

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"strings"
	"time"

	"filecanvas/internal/files"
)

// Index keeps what readers found in files and which cached pictures came
// from which file. Without one, details are read from the file every time.
type Index interface {
	Details(ctx context.Context, sourceID, path, kind string, size int64, modified time.Time) (body []byte, failure string, ok bool, err error)
	PutDetails(ctx context.Context, sourceID, path, kind string, size int64, modified time.Time, body []byte, failure string) error
	RecordPicture(ctx context.Context, cachePath, version, sourceID, path string, bytes int) error
}

type noIndex struct{}

func (noIndex) Details(context.Context, string, string, string, int64, time.Time) ([]byte, string, bool, error) {
	return nil, "", false, nil
}
func (noIndex) PutDetails(context.Context, string, string, string, int64, time.Time, []byte, string) error {
	return nil
}
func (noIndex) RecordPicture(context.Context, string, string, string, string, int) error { return nil }

// Failures recorded with details. Anything else (a cancelled request, a
// source going offline) is not the file's doing and is tried again.
var lastingFailures = map[string]error{
	"invalid_video": ErrInvalidVideo,
	"invalid_image": ErrInvalidImage,
	"invalid_audio": ErrInvalidAudio,
	"unsupported":   ErrUnsupportedType,
	"too_large":     ErrTooLarge,
}

func lastingFailure(err error) string {
	for name, failure := range lastingFailures {
		if errors.Is(err, failure) {
			return name
		}
	}
	return ""
}

// cachedDetails returns the details recorded for this version of the file,
// or reads and records them.
func cachedDetails[T any](ctx context.Context, s *Service, kind, sourceID, filePath string, file files.File, read func() (T, error)) (T, error) {
	var details T
	body, failure, ok, err := s.index.Details(ctx, sourceID, filePath, kind, file.Size, file.ModTime)
	if err != nil {
		s.logger.Warn("index read failed", "error", err)
	}
	if ok {
		if known, isKnown := lastingFailures[failure]; isKnown {
			return details, known
		}
		if json.Unmarshal(body, &details) == nil {
			return details, nil
		}
	}
	details, err = read()
	if err != nil {
		if name := lastingFailure(err); name != "" {
			s.putDetails(ctx, kind, sourceID, filePath, file, nil, name)
		}
		return details, err
	}
	if body, err := json.Marshal(details); err == nil {
		s.putDetails(ctx, kind, sourceID, filePath, file, body, "")
	}
	return details, nil
}

func (s *Service) putDetails(ctx context.Context, kind, sourceID, filePath string, file files.File, body []byte, failure string) {
	// Recorded even if the request that read them has gone.
	if err := s.index.PutDetails(context.WithoutCancel(ctx), sourceID, filePath, kind, file.Size, file.ModTime, body, failure); err != nil {
		s.logger.Warn("index write failed", "error", err)
	}
}

type backgroundKey struct{}

// Background marks work done ahead of time rather than for someone waiting:
// it waits for its own slot and runs FFmpeg at the lowest priority.
func Background(ctx context.Context) context.Context {
	return context.WithValue(ctx, backgroundKey{}, true)
}

func isBackground(ctx context.Context) bool { return ctx.Value(backgroundKey{}) != nil }

func niceness(ctx context.Context) int {
	if isBackground(ctx) {
		return 19
	}
	return toolNiceness
}

var audioExtensions = map[string]bool{
	".mp3": true, ".flac": true, ".m4a": true, ".aac": true, ".alac": true,
	".ogg": true, ".oga": true, ".opus": true, ".wav": true,
}

// Wants reports whether Prepare does anything for a file with this name.
func (s *Service) Wants(filePath string) bool {
	extension := strings.ToLower(path.Ext(filePath))
	switch {
	case videoExtensions[extension]:
		return s.tools.ffmpeg != "" && s.tools.ffprobe != ""
	default:
		return thumbnailExtensions[extension] || audioExtensions[extension]
	}
}

// PrepareVersion names what Prepare makes. When it changes, every file is
// prepared again.
func (s *Service) PrepareVersion() string {
	video := "no-video"
	if s.tools.ffmpeg != "" && s.tools.ffprobe != "" {
		video = fmt.Sprintf("video-storyboard-%d", StoryboardFrames)
		if s.tools.tonemap {
			video += "-tonemap"
		}
	}
	return strings.Join([]string{prepareRevision, rendererVersion, s.format.name, video}, "/")
}

// Bump prepareRevision when Prepare makes or records something it didn't
// before, so files done by an older server are prepared again.
const prepareRevision = "3"

// The size of the pictures tiles show; larger ones are made when asked for.
const preparedSize = 256

// PrepareCover reads a file's details and makes the picture its tile shows:
// a video's poster, a photo's thumbnail, a song's cover. It is the quick
// part of Prepare, so a worker can give every tile a picture first.
func (s *Service) PrepareCover(ctx context.Context, sourceID, filePath string) error {
	return s.prepare(ctx, sourceID, filePath, false)
}

// Prepare does everything PrepareCover does, and makes a video's storyboard,
// before anyone asks. Errors that come from the file itself are lasting; see
// LastingFailure.
func (s *Service) Prepare(ctx context.Context, sourceID, filePath string) error {
	return s.prepare(ctx, sourceID, filePath, true)
}

func (s *Service) prepare(ctx context.Context, sourceID, filePath string, everything bool) error {
	ctx = Background(ctx)
	extension := strings.ToLower(path.Ext(filePath))
	switch {
	case !s.Wants(filePath):
		return nil
	case videoExtensions[extension]:
		info, err := s.Video(ctx, sourceID, filePath)
		if err != nil {
			return err
		}
		if _, err := s.Thumbnail(ctx, sourceID, filePath, preparedSize); err != nil {
			return err
		}
		if !everything || info.Duration <= 0 {
			return nil
		}
		if _, err := s.Storyboard(ctx, sourceID, filePath, preparedSize); err != nil {
			return err
		}
	case thumbnailExtensions[extension]:
		if _, err := s.ImageDetails(ctx, sourceID, filePath); err != nil {
			return err
		}
		if _, err := s.Thumbnail(ctx, sourceID, filePath, preparedSize); err != nil {
			return err
		}
	case audioExtensions[extension]:
		metadata, err := s.Audio(ctx, sourceID, filePath)
		if err != nil || !metadata.HasArtwork {
			return err
		}
		if _, err := s.Artwork(ctx, sourceID, filePath, preparedSize); err != nil {
			return err
		}
	}
	return nil
}

// LastingFailure names an error that comes from the file itself, which
// trying again won't change, or returns "" for one that might pass.
func (s *Service) LastingFailure(err error) string { return lastingFailure(err) }

// Forget deletes cached pictures, given their cache paths.
func (s *Service) Forget(cachePaths []string) {
	for _, name := range cachePaths {
		if err := s.cache.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			s.logger.Warn("thumbnail cache delete failed", "error", err)
		}
	}
}

// PruneCache deletes cached pictures the index doesn't know, such as those of
// an older renderer or made before the index existed. Recent files are left
// alone: a picture is written a moment before it is recorded.
func (s *Service) PruneCache(ctx context.Context, known map[string]bool) (int, error) {
	cutoff := time.Now().Add(-time.Hour)
	removed := 0
	err := fs.WalkDir(s.cache.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || ctx.Err() != nil {
			return errors.Join(err, ctx.Err())
		}
		if entry.IsDir() || known[name] {
			return nil
		}
		info, err := entry.Info()
		if err != nil || info.ModTime().After(cutoff) {
			return nil
		}
		if err := s.cache.Remove(name); err == nil {
			removed++
		}
		return nil
	})
	return removed, err
}
