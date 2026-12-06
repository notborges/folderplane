package audio

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"strings"
	"testing"
)

var coverSignature = []byte("\x89PNG\r\n\x1a\nplaceholder")

func safeSize(n int) []byte {
	return []byte{byte(n >> 21 & 127), byte(n >> 14 & 127), byte(n >> 7 & 127), byte(n & 127)}
}

func flacFixture() []byte {
	stream := make([]byte, 34)
	binary.BigEndian.PutUint64(stream[10:], 44100<<44|1<<41|23<<36|88200)
	tags := commentsFixture("test", "TITLE=Title")
	return concat([]byte("fLaC"), flacBlock(0, stream), flacBlock(0x84, tags))
}

func flacBlock(kind byte, data []byte) []byte {
	return concat([]byte{kind}, be32(uint32(len(data)))[1:], data)
}

func pictureFixture(kind uint32, artwork []byte) []byte {
	mime := []byte("image/incorrect")
	return concat(be32(kind), be32(uint32(len(mime))), mime, be32(0), make([]byte, 16), be32(uint32(len(artwork))), artwork)
}

func commentsFixture(vendor string, tags ...string) []byte {
	data := concat(le32(uint32(len(vendor))), []byte(vendor), le32(uint32(len(tags))))
	for _, tag := range tags {
		data = append(data, le32(uint32(len(tag)))...)
		data = append(data, tag...)
	}
	return data
}

func box(kind string, contents ...[]byte) []byte {
	data := concat(contents...)
	return concat(be32(uint32(len(data)+8)), []byte(kind), data)
}

func TestOggMetadataReadsStayBounded(t *testing.T) {
	for _, codec := range []string{"Vorbis", "Opus"} {
		t.Run(codec, func(t *testing.T) {
			data := oggFixture(codec)
			r := &observedReader{ReadSeeker: bytes.NewReader(data)}
			m, cover, err := Read(t.Context(), r, int64(len(data)))
			if err != nil || m.Codec != codec || len(cover) == 0 {
				t.Fatalf("valid metadata read failed: %+v %v", m, err)
			}
			if r.bytesRead >= len(data)/2 {
				t.Fatalf("duration read %d of %d bytes", r.bytesRead, len(data))
			}
		})
	}
}

func oggFixture(codec string) []byte {
	var header, prefix []byte
	var granule uint64
	if codec == "Vorbis" {
		header = concat([]byte("\x01vorbis"), le32(0), []byte{2}, le32(44100), le32(0), le32(160000), le32(0), []byte{0xb8, 1})
		prefix = []byte("\x03vorbis")
		granule = 110250
	} else {
		header = concat([]byte("OpusHead\x01\x02\x38\x01"), le32(44100), []byte{0, 0, 0})
		prefix = []byte("OpusTags")
		granule = 120312
	}
	tags := concat(prefix, commentsFixture(strings.Repeat("x", 255), "TITLE=Title",
		"METADATA_BLOCK_PICTURE="+base64.StdEncoding.EncodeToString(pictureFixture(3, coverSignature))))
	const serial = 42
	return concat(oggTestPage(2, 0, serial, 0, header), oggTestPage(0, math.MaxUint64, serial, 1, tags[:255]),
		oggTestPage(1, 0, serial, 2, tags[255:]), make([]byte, 1<<20),
		oggTestPage(4, granule, serial, 3, []byte("last")),
		oggTestPage(4, granule*2, 99, 0, []byte("other stream")))
}

func oggTestPage(flags byte, granule uint64, serial, sequence uint32, packet []byte) []byte {
	header := concat([]byte{'O', 'g', 'g', 'S', 0, flags}, binary.LittleEndian.AppendUint64(nil, granule), le32(serial),
		le32(sequence), le32(0), []byte{1, byte(len(packet))})
	page := concat(header, packet)
	binary.LittleEndian.PutUint32(page[22:], oggChecksum(page))
	return page
}

func waveFixture() []byte {
	format := concat([]byte{1, 0, 1, 0}, le32(8000), le32(8000), []byte{1, 0, 8, 0})
	wave := concat([]byte("WAVE"), waveChunk("fmt ", format), waveChunk("data", make([]byte, 8)))
	return concat([]byte("RIFF"), le32(uint32(len(wave))), wave)
}

func waveChunk(kind string, contents []byte) []byte {
	return concat([]byte(kind), le32(uint32(len(contents))), contents, make([]byte, len(contents)%2))
}

func TestMalformedAndUnsupported(t *testing.T) {
	wave, mp4, flac, ogg := waveFixture(), box("moov", box("free")), flacFixture(), oggFixture("Opus")
	for _, tc := range []struct {
		name string
		data []byte
		err  error
	}{
		{"MP3 truncated tag", []byte("ID3\x04\x00\x00\x00\x00\x00\x20short"), ErrInvalid},
		{"MP3 invalid syncsafe size", []byte("ID3\x04\x00\x00\x80\x00\x00\x00"), ErrInvalid},
		{"WAV truncated", wave[:len(wave)-1], ErrInvalid},
		{"FLAC truncated block", flac[:len(flac)-1], ErrInvalid},
		{"MP4 truncated box", mp4[:len(mp4)-1], ErrInvalid},
		{"MP4 overflowing box", concat(be32(1), []byte("moov"), bytes.Repeat([]byte{0xff}, 8)), ErrInvalid},
		{"Ogg truncated packet", ogg[:100], ErrInvalid},
		{"Ogg unsupported codec", oggTestPage(2, 0, 4, 0, []byte("theora")), ErrUnsupported},
		{"MP4 no audio", concat(box("ftyp"), box("moov")), ErrUnsupported},
		{"raw AAC", []byte("\xff\xf1\x50\x80\x00\x1f\xfc"), ErrUnsupported},
		{"text", []byte("just some text"), ErrUnsupported},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, _, err := Read(t.Context(), bytes.NewReader(tc.data), int64(len(tc.data))); !errors.Is(err, tc.err) {
				t.Fatalf("got %v, want %v", err, tc.err)
			}
		})
	}
}

func TestAudioReadLimitsAndCancellation(t *testing.T) {
	t.Run("oversized ID3", func(t *testing.T) {
		f, err := os.CreateTemp(t.TempDir(), "audio")
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		length := maxBlockBytes + 1
		if _, err := f.Write(concat([]byte("ID3\x04\x00\x00"), safeSize(length))); err != nil {
			t.Fatal(err)
		}
		size := int64(length + 10)
		if err := f.Truncate(size); err != nil {
			t.Fatal(err)
		}
		r := &observedReader{ReadSeeker: f}
		if _, _, err := Read(t.Context(), r, size); !errors.Is(err, ErrTooLarge) || r.bytesRead >= length {
			t.Fatalf("read %d bytes, err %v", r.bytesRead, err)
		}
	})
	t.Run("cancellation during read", func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		data := flacFixture()
		r := &observedReader{ReadSeeker: bytes.NewReader(data), onRead: cancel}
		if _, _, err := Read(ctx, r, int64(len(data))); !errors.Is(err, context.Canceled) {
			t.Fatalf("got %v, want cancellation", err)
		}
	})
}

type observedReader struct {
	io.ReadSeeker
	bytesRead int
	onRead    func()
}

func (r *observedReader) Read(data []byte) (int, error) {
	n, err := r.ReadSeeker.Read(data)
	r.bytesRead += n
	if r.onRead != nil {
		r.onRead()
	}
	return n, err
}

func concat(parts ...[]byte) []byte { return bytes.Join(parts, nil) }
func be32(value uint32) []byte      { return binary.BigEndian.AppendUint32(nil, value) }
func le32(value uint32) []byte      { return binary.LittleEndian.AppendUint32(nil, value) }
