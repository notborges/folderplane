package preview

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"filecanvas/internal/storage/local"
)

// newVideoService needs FFmpeg on PATH; the fixtures are made by it too.
func newVideoService(t *testing.T) (*Service, string) {
	t.Helper()
	findTool := func(name string) string {
		tool, err := exec.LookPath(name)
		if err != nil {
			if os.Getenv("FILECANVAS_REQUIRE_MEDIA_TOOLS") == "1" {
				t.Fatalf("required media tool %s is not installed", name)
			}
			t.Skipf("%s is not installed", name)
		}
		return tool
	}
	ffmpeg, ffprobe := findTool("ffmpeg"), findTool("ffprobe")
	root := t.TempDir()
	browser, err := local.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { browser.Close() })
	service, err := New(context.Background(), browserOpener{browser}, Options{
		CacheDirectory: t.TempDir(),
		Tools:          Tools{FFmpeg: ffmpeg, FFprobe: ffprobe},
		Logger:         slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { service.Close() })
	return service, root
}

func makeVideo(t *testing.T, name string) {
	t.Helper()
	ffmpeg(t, "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=10", "-t", "6", "-pix_fmt", "yuv420p", name)
}

func ffmpeg(t *testing.T, args ...string) {
	t.Helper()
	if output, err := exec.Command("ffmpeg", append([]string{"-nostdin", "-loglevel", "error"}, args...)...).CombinedOutput(); err != nil {
		t.Fatalf("make fixture: %v %s", err, output)
	}
}

func TestVideoPreviewFromRootedInput(t *testing.T) {
	service, root := newVideoService(t)
	makeVideo(t, filepath.Join(root, "clip.mp4"))
	info, err := service.Video(t.Context(), "files", "clip.mp4")
	if err != nil || info.Width != 640 || info.Height != 360 || info.VideoCodec == "" {
		t.Fatalf("valid rooted input could not be probed: %+v %v", info, err)
	}
	poster, err := service.Thumbnail(t.Context(), "files", "clip.mp4", 256)
	if err != nil || len(poster.Data) == 0 {
		t.Fatalf("valid rooted input could not produce a preview: %v", err)
	}
}

// A playlist that names a file outside the source must not be followed:
// FFmpeg reads only the descriptor it was given.
func TestVideoInputCannotReachOtherFiles(t *testing.T) {
	service, root := newVideoService(t)
	outside := filepath.Join(t.TempDir(), "outside.mp4")
	makeVideo(t, outside)
	playlist := "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n" +
		"#EXTINF:6.0,\nfile:" + outside + "\n#EXTINF:6.0,\n" + outside + "\n#EXT-X-ENDLIST\n"
	if err := os.WriteFile(filepath.Join(root, "playlist.mp4"), []byte(playlist), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := service.Video(ctx, "files", "playlist.mp4"); !errors.Is(err, ErrInvalidVideo) {
		t.Fatalf("probe followed the playlist: %v", err)
	}
	if _, err := service.Thumbnail(ctx, "files", "playlist.mp4", 256); !errors.Is(err, ErrInvalidVideo) {
		t.Fatalf("frame followed the playlist: %v", err)
	}
}

func TestVideoWithoutFFmpeg(t *testing.T) {
	service, root, _ := newService(t)
	if err := os.WriteFile(filepath.Join(root, "clip.mp4"), []byte("not checked"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := service.Thumbnail(ctx, "files", "clip.mp4", 256); !errors.Is(err, ErrUnsupportedType) {
		t.Fatalf("poster: %v", err)
	}
	if _, err := service.Video(ctx, "files", "clip.mp4"); !errors.Is(err, ErrUnsupportedType) {
		t.Fatalf("details: %v", err)
	}
}
