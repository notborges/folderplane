package httpapi_test

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/preview"
)

func TestAudioAndArtwork(t *testing.T) {
	f := newFixture(t, nil)
	var cover bytes.Buffer
	if err := png.Encode(&cover, image.NewGray(image.Rect(0, 0, 640, 320))); err != nil {
		t.Fatal(err)
	}
	writeAudio := func(name string, picture []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(f.root, name), audioFLAC(picture), 0600); err != nil {
			t.Fatal(err)
		}
	}
	// A misleading extension and MIME declaration must not affect detection.
	writeAudio("track.jpg", cover.Bytes())
	writeAudio("plain.flac", nil)
	writeAudio("gif.flac", []byte("GIF89a"))
	writeAudio("broken-cover.flac", []byte("\x89PNG\r\n\x1a\n"))

	audioURL := "/api/v1/sources/files/audio?path="
	w := f.do(t, "GET", audioURL+"track.jpg", "")
	m := decode[preview.AudioMetadata](t, w)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || m.Codec != "FLAC" || !m.HasArtwork ||
		m.Title != "Title" {
		t.Fatalf("audio: %d %v %s", w.Code, w.Header(), w.Body)
	}
	w = f.do(t, "GET", audioURL+"gif.flac", "")
	if w.Code != 200 || decode[preview.AudioMetadata](t, w).HasArtwork {
		t.Fatalf("GIF artwork advertised: %d %s", w.Code, w.Body)
	}

	if w := f.do(t, "GET", "/api/v1/sources/files/artwork?path=escape.txt", ""); w.Code != http.StatusForbidden {
		t.Fatalf("artwork escaped its source: %d %s", w.Code, w.Body)
	}

	artURL := "/api/v1/sources/files/artwork?path=track.jpg"
	for _, tc := range []struct {
		query string
		size  int
	}{{"", 256}, {"&size=512", 512}} {
		w = f.do(t, "GET", artURL+tc.query, "")
		h := w.Header()
		if w.Code != 200 || h.Get("Content-Type") != "image/jpeg" || h.Get("Cache-Control") != "no-store" ||
			h.Get("Content-Security-Policy") != "default-src 'none'; frame-ancestors 'none'; sandbox" || h.Get("Last-Modified") == "" {
			t.Fatalf("artwork: %d %v", w.Code, h)
		}
		cfg, err := jpeg.DecodeConfig(w.Body)
		if err != nil || cfg.Width != tc.size || cfg.Height != tc.size/2 {
			t.Fatalf("artwork dimensions: %+v %v", cfg, err)
		}
		w = f.do(t, "GET", artURL+tc.query, "", "If-Modified-Since", h.Get("Last-Modified"))
		if w.Code != http.StatusNotModified || w.Body.Len() != 0 {
			t.Fatalf("conditional artwork: %d %v", w.Code, w.Header())
		}
	}
	w = f.do(t, "GET", "/api/v1/sources/files/thumbnail?path=track.jpg", "")
	if w.Code != 422 || decode[apiError](t, w).Error.Code != "invalid_image" {
		t.Fatalf("thumbnail used artwork cache: %d %s", w.Code, w.Body)
	}
	if err := os.Remove(filepath.Join(f.root, "track.jpg")); err != nil {
		t.Fatal(err)
	}
	w = f.do(t, "GET", artURL, "")
	if w.Code != 404 || decode[apiError](t, w).Error.Code != "not_found" {
		t.Fatalf("removed source served from cache: %d %s", w.Code, w.Body)
	}
	for _, tc := range []struct {
		path, code string
		status     int
	}{
		{"plain.flac", "no_artwork", 404},
		{"gif.flac", "no_artwork", 404},
		{"broken-cover.flac", "invalid_image", 422},
		{"plain.flac&size=300", "invalid_size", 400},
	} {
		w = f.do(t, "GET", "/api/v1/sources/files/artwork?path="+tc.path, "")
		if w.Code != tc.status || decode[apiError](t, w).Error.Code != tc.code {
			t.Fatalf("%s: %d %s", tc.path, w.Code, w.Body)
		}
	}
}

func audioFLAC(image []byte) []byte {
	var f bytes.Buffer
	f.WriteString("fLaC")
	writeBlock := func(kind byte, data []byte) {
		f.WriteByte(kind)
		f.Write(binary.BigEndian.AppendUint32(nil, uint32(len(data)))[1:])
		f.Write(data)
	}
	stream := make([]byte, 34)
	binary.BigEndian.PutUint64(stream[10:], 44100<<44|1<<41|23<<36|88200)
	writeBlock(0, stream)
	tags := binary.LittleEndian.AppendUint32(nil, 0) // empty vendor
	tags = binary.LittleEndian.AppendUint32(tags, 1)
	tags = binary.LittleEndian.AppendUint32(tags, uint32(len("TITLE=Title")))
	tags = append(tags, "TITLE=Title"...)
	if image == nil {
		writeBlock(0x84, tags)
		return f.Bytes()
	}
	writeBlock(4, tags)
	picture := binary.BigEndian.AppendUint32(nil, 3) // front cover
	picture = binary.BigEndian.AppendUint32(picture, uint32(len("image/tiff")))
	picture = append(picture, "image/tiff"...)
	picture = append(picture, make([]byte, 20)...) // description length and advisory dimensions
	picture = binary.BigEndian.AppendUint32(picture, uint32(len(image)))
	picture = append(picture, image...)
	writeBlock(0x86, picture)
	return f.Bytes()
}
