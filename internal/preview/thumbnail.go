package preview

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif" // registers the decoder; gif.Decode yields only the first frame
	"image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"time"

	"filecanvas/internal/files"
)

const (
	maxThumbnailSourceBytes = 64 << 20
	maxThumbnailPixels      = 60_000_000
	jpegQuality             = 82
	webpQuality             = 78
	// Bump rendererVersion whenever output for the same input would change,
	// so stale cache entries are never served.
	rendererVersion = "2"
	variant         = "white"
)

type Thumbnail struct {
	Data []byte
	Type string // image/webp, or image/jpeg without a WebP encoder
	// ModTime is the source file's modification time.
	ModTime time.Time
}

// imageFormat is the encoding of everything the cache holds. WebP is about a
// third smaller than JPEG at the same quality; it needs FFmpeg's libwebp,
// since Go's standard library only encodes JPEG and PNG.
type imageFormat struct{ name, mime, extension string }

var (
	webpFormat = imageFormat{"webp", "image/webp", ".webp"}
	jpegFormat = imageFormat{"jpeg", "image/jpeg", ".jpg"}
)

var thumbnailExtensions = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".gif": true}

// Thumbnail returns a picture of an image or video no larger than size×size. The source file is
// opened on every call, even on a cache hit, so a removed or no longer
// reachable file is never served from the cache.
func (s *Service) Thumbnail(ctx context.Context, sourceID, filePath string, size int) (Thumbnail, error) {
	if size != 256 && size != 512 {
		return Thumbnail{}, fmt.Errorf("unsupported thumbnail size %d", size)
	}
	extension := strings.ToLower(path.Ext(filePath))
	if videoExtensions[extension] {
		return s.videoPicture(ctx, sourceID, filePath, size, poster, 0)
	}
	if !thumbnailExtensions[extension] {
		return Thumbnail{}, ErrUnsupportedType
	}
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return Thumbnail{}, err
	}
	defer file.Content.Close()
	if file.Size > maxThumbnailSourceBytes {
		return Thumbnail{}, ErrTooLarge
	}
	key := cacheKey(sourceID, filePath, size, file, variant+"-"+s.format.name)
	return s.cachedImage(ctx, key, sourceID, filePath, file.ModTime, s.slots, func() ([]byte, error) {
		return s.render(ctx, file.Content, size)
	})
}

// cachedImage serves a cache entry, or makes it while holding one of slots,
// or of the background slot for work done ahead of time.
func (s *Service) cachedImage(ctx context.Context, key, sourceID, filePath string, modified time.Time, slots chan struct{}, produce func() ([]byte, error)) (Thumbnail, error) {
	if err := ctx.Err(); err != nil {
		return Thumbnail{}, err
	}
	picture := Thumbnail{Type: s.format.mime, ModTime: modified}
	if data, ok := s.cached(key); ok {
		// The worker records pictures it finds already made, which may be
		// older than the index; otherwise pruning would delete them.
		if isBackground(ctx) {
			s.recordPicture(ctx, key, sourceID, filePath, len(data))
		}
		picture.Data = data
		return picture, ctx.Err()
	}
	if isBackground(ctx) {
		slots = s.backgroundSlots
	}
	if err := acquire(ctx, slots); err != nil {
		return Thumbnail{}, err
	}
	defer release(slots)
	// A concurrent request for the same picture may have finished while this
	// one waited for a slot.
	if data, ok := s.cached(key); ok {
		picture.Data = data
		return picture, ctx.Err()
	}
	data, err := produce()
	if err != nil {
		return Thumbnail{}, err
	}
	if err := s.store(key, data); err != nil {
		s.logger.Warn("thumbnail cache write failed", "error", err)
	} else {
		s.recordPicture(ctx, key, sourceID, filePath, len(data))
	}
	picture.Data = data
	return picture, ctx.Err()
}

type contextSeeker struct {
	io.ReadSeeker
	ctx context.Context
}

func (r contextSeeker) Read(data []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.ReadSeeker.Read(data)
}

func (s *Service) recordPicture(ctx context.Context, key, sourceID, filePath string, bytes int) {
	if err := s.index.RecordPicture(context.WithoutCancel(ctx), s.cachePath(key), s.PrepareVersion(), sourceID, filePath, bytes); err != nil {
		s.logger.Warn("index write failed", "error", err)
	}
}

func (s *Service) render(ctx context.Context, input io.ReadSeeker, size int) ([]byte, error) {
	r := contextSeeker{ReadSeeker: input, ctx: ctx}
	config, format, err := image.DecodeConfig(r)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil || config.Width < 1 || config.Height < 1 {
		return nil, ErrInvalidImage
	}
	// Checked before decoding: a small file can declare enormous dimensions.
	if config.Width > maxThumbnailPixels/config.Height {
		return nil, ErrTooLarge
	}
	orientation := 1
	if format == "jpeg" {
		if _, err := r.Seek(0, io.SeekStart); err != nil {
			return nil, ErrInvalidImage
		}
		orientation = jpegOrientation(r)
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, ErrInvalidImage
	}
	img, _, err := image.Decode(r)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, ErrInvalidImage
	}
	width, height := img.Bounds().Dx(), img.Bounds().Dy()
	if orientation >= 5 {
		width, height = height, width
	}
	width, height = fitWithin(width, height, size)
	if orientation >= 5 {
		width, height = height, width
	}
	resized, err := shrink(ctx, img, width, height)
	if err != nil {
		return nil, err
	}
	return s.encode(ctx, orient(resized, orientation))
}

func (s *Service) encode(ctx context.Context, img *image.RGBA) ([]byte, error) {
	if s.format == webpFormat {
		return s.tools.encodeWebP(ctx, img, niceness(ctx))
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: jpegQuality}); err != nil {
		return nil, err
	}
	return out.Bytes(), ctx.Err()
}

// The key covers everything that changes the output. Size and nanosecond
// modification time stand in for file identity; an edit that preserves both
// is not detected.
func cacheKey(sourceID, filePath string, size int, file files.File, variant string) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%s\x00%s\x00%s\x00%d\x00%d\x00%d\x00%s",
		rendererVersion, sourceID, filePath, size, file.ModTime.UnixNano(), file.Size, variant))
	return hex.EncodeToString(sum[:])
}

func (s *Service) cachePath(key string) string {
	return path.Join(key[:2], key+s.format.extension)
}

func (s *Service) cached(key string) ([]byte, bool) {
	data, err := s.cache.ReadFile(s.cachePath(key))
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			s.logger.Warn("thumbnail cache read failed", "error", err)
		}
		return nil, false
	}
	return data, true
}

// store publishes a cache entry atomically: readers see either no file or a
// complete one, never a partial write.
func (s *Service) store(key string, data []byte) error {
	final := s.cachePath(key)
	if err := s.cache.MkdirAll(path.Dir(final), 0o700); err != nil {
		return err
	}
	temporary := path.Join(path.Dir(final), "."+key+"."+rand.Text()+".tmp")
	file, err := s.cache.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = s.cache.Rename(temporary, final)
	}
	if err != nil {
		s.cache.Remove(temporary)
	}
	return err
}
