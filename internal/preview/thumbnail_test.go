package preview

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/files"
	"filecanvas/internal/storage/local"
)

type browserOpener struct{ browser *local.Browser }

func (o browserOpener) OpenFile(ctx context.Context, _, path string) (files.File, error) {
	return o.browser.OpenFile(ctx, path)
}

func newService(t *testing.T) (*Service, string, string) {
	t.Helper()
	root, cacheDir := t.TempDir(), t.TempDir()
	browser, err := local.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { browser.Close() })
	service, err := New(context.Background(), browserOpener{browser}, Options{CacheDirectory: cacheDir, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { service.Close() })
	return service, root, cacheDir
}

func TestThumbnailBoundsAndSourceAccess(t *testing.T) {
	service, root, _ := newService(t)
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewGray(image.Rect(0, 0, 1024, 512))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "wide.PNG"), data.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	first, err := service.Thumbnail(context.Background(), "files", "wide.PNG", 512)
	if err != nil {
		t.Fatal(err)
	}
	config, err := jpeg.DecodeConfig(bytes.NewReader(first.Data))
	if err != nil || config.Width != 512 || config.Height != 256 {
		t.Fatalf("thumbnail %+v, %v", config, err)
	}
	if err := os.Remove(filepath.Join(root, "wide.PNG")); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Thumbnail(context.Background(), "files", "wide.PNG", 512); !errors.Is(err, files.ErrNotFound) {
		t.Fatalf("a removed file must not be served from the cache: %v", err)
	}
}

func TestThumbnailRefusals(t *testing.T) {
	service, root, _ := newService(t)
	write := func(name string, data []byte) {
		if err := os.WriteFile(filepath.Join(root, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	// A valid PNG header declaring 10000×10000 pixels: tiny on disk, but
	// decoding it would need 400 MB.
	var bomb bytes.Buffer
	bomb.Write([]byte("\x89PNG\r\n\x1a\n"))
	ihdr := binary.BigEndian.AppendUint32(nil, 10000)
	ihdr = binary.BigEndian.AppendUint32(ihdr, 10000)
	ihdr = append(ihdr, 8, 6, 0, 0, 0)
	writeChunk(&bomb, "IHDR", ihdr)
	write("bomb.png", bomb.Bytes())
	write("notes.txt", []byte("hello"))
	write("broken.jpg", []byte("not a jpeg"))
	for name, want := range map[string]error{
		"bomb.png":   ErrTooLarge,
		"notes.txt":  ErrUnsupportedType,
		"broken.jpg": ErrInvalidImage,
	} {
		if _, err := service.Thumbnail(context.Background(), "files", name, 256); !errors.Is(err, want) {
			t.Errorf("%s: got %v, want %v", name, err, want)
		}
	}
}

func TestTIFFOrientationIgnoresHostileOffsets(t *testing.T) {
	for _, tiff := range [][]byte{
		[]byte("MM\x00\x2a\xff\xff\xff\xf0"),
		[]byte("II\x2a\x00\x08\x00\x00\x00\xff\xff"),
		[]byte("XX\x00\x2a\x00\x00\x00\x08"),
	} {
		if got := tiffOrientation(tiff); got != 0 {
			t.Errorf("%q: got %d", tiff, got)
		}
	}
}
