// Package audio reads metadata and embedded cover images without decoding audio.
package audio

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"strconv"
	"strings"
)

var (
	ErrUnsupported = errors.New("unsupported audio format")
	ErrInvalid     = errors.New("invalid audio container")
	ErrTooLarge    = errors.New("audio metadata exceeds the preview limit")
)

const (
	maxBlockBytes = 16 << 20
	maxReadBytes  = 64 << 20
	maxRecords    = 16_384
	maxTextBytes  = 16 << 10
)

type Metadata struct {
	Title           string  `json:"title,omitempty"`
	Artist          string  `json:"artist,omitempty"`
	Album           string  `json:"album,omitempty"`
	AlbumArtist     string  `json:"albumArtist,omitempty"`
	Track           int     `json:"track,omitempty"`
	Year            int     `json:"year,omitempty"`
	Genre           string  `json:"genre,omitempty"`
	DurationSeconds float64 `json:"durationSeconds,omitempty"`
	SampleRate      int     `json:"sampleRate,omitempty"`
	BitDepth        int     `json:"bitDepth,omitempty"`
	Channels        int     `json:"channels,omitempty"`
	Bitrate         int     `json:"bitrate,omitempty"` // kilobits per second
	Codec           string  `json:"codec"`
	HasArtwork      bool    `json:"hasArtwork"`
}

type parser struct {
	ctx       context.Context
	file      io.ReadSeeker
	size      int64
	bytesLeft int64
	records   int
	err       error
	metadata  Metadata
	artwork   []byte
	front     bool
}

// Read uses the opened file's size to bound all seeks and declared lengths.
// The caller retains ownership of the handle.
func Read(ctx context.Context, file io.ReadSeeker, size int64) (Metadata, []byte, error) {
	if size < 0 {
		return Metadata{}, nil, ErrInvalid
	}
	p := parser{ctx: ctx, file: file, size: size, bytesLeft: maxReadBytes}
	var header [12]byte
	n := int(min(size, int64(len(header))))
	if !p.read(0, header[:n]) {
		return Metadata{}, nil, p.err
	}
	h := header[:n]
	var err error
	switch {
	case bytes.HasPrefix(h, []byte("fLaC")):
		err = p.flac()
	case bytes.HasPrefix(h, []byte("OggS")):
		err = p.ogg()
	case len(h) >= 12 && string(h[:4]) == "RIFF" && string(h[8:12]) == "WAVE":
		err = p.wav()
	case len(h) >= 8 && isMP4Box(string(h[4:8])):
		err = p.mp4()
	case bytes.HasPrefix(h, []byte("ID3")) || (len(h) >= 4 && mpegFrame(h).rate != 0):
		err = p.mp3()
	default:
		err = ErrUnsupported
	}
	if p.err != nil {
		err = p.err
	}
	if contextErr := ctx.Err(); contextErr != nil {
		err = contextErr
	}
	if err != nil {
		return Metadata{}, nil, err
	}
	p.metadata.HasArtwork = len(p.artwork) > 0
	return p.metadata, p.artwork, nil
}

func (p *parser) active() bool {
	if p.err == nil {
		p.err = p.ctx.Err()
	}
	return p.err == nil
}

func (p *parser) step() bool {
	p.records++
	if p.records > maxRecords && p.err == nil {
		p.err = ErrTooLarge
	}
	return p.active()
}

func (p *parser) contains(offset, length int64) bool {
	return offset >= 0 && length >= 0 && offset <= p.size && length <= p.size-offset
}

func (p *parser) read(offset int64, dst []byte) bool {
	length := int64(len(dst))
	if !p.active() || !p.contains(offset, length) {
		return false
	}
	if length > p.bytesLeft {
		p.err = ErrTooLarge
		return false
	}
	p.bytesLeft -= length
	if _, err := p.file.Seek(offset, io.SeekStart); err != nil {
		p.err = err
		return false
	}
	for len(dst) > 0 && p.active() {
		n := min(len(dst), 64<<10)
		if _, err := io.ReadFull(p.file, dst[:n]); err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				err = ErrInvalid
			}
			p.err = err
			return false
		}
		dst = dst[n:]
	}
	return p.active()
}

func (p *parser) block(offset, length int64) []byte {
	if !p.active() || !p.contains(offset, length) {
		return nil
	}
	if length > maxBlockBytes || length > p.bytesLeft {
		p.err = ErrTooLarge
		return nil
	}
	data := make([]byte, int(length))
	if !p.read(offset, data) {
		return nil
	}
	return data
}

func (p *parser) cover(data []byte, front bool) {
	if len(data) > maxBlockBytes || (p.artwork != nil && (!front || p.front)) {
		return
	}
	if bytes.HasPrefix(data, []byte("\xff\xd8\xff")) || bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		p.artwork = data
		p.front = front
	}
}

func (m *Metadata) tag(key, value string) {
	value = strings.TrimSpace(strings.Trim(value, "\x00"))
	if value == "" || len(value) > maxTextBytes {
		return
	}
	switch key {
	case "TITLE":
		setText(&m.Title, value)
	case "ARTIST":
		setText(&m.Artist, value)
	case "ALBUM":
		setText(&m.Album, value)
	case "ALBUMARTIST", "ALBUM ARTIST", "ALBUM_ARTIST":
		setText(&m.AlbumArtist, value)
	case "GENRE":
		setText(&m.Genre, value)
	case "TRACKNUMBER":
		if m.Track == 0 {
			number, _, _ := strings.Cut(value, "/")
			m.Track = positiveInt(strings.TrimSpace(number))
		}
	case "DATE", "YEAR":
		if m.Year == 0 && len(value) >= 4 {
			m.Year = positiveInt(value[:4])
		}
	}
}

func setText(field *string, value string) {
	if *field == "" {
		*field = strings.ToValidUTF8(value, "\uFFFD")
	}
}

func positiveInt(value string) int {
	n, err := strconv.Atoi(value)
	if err != nil || n < 1 {
		return 0
	}
	return n
}

func (m *Metadata) averageBitrate(bytes int64) {
	if m.Bitrate == 0 && m.DurationSeconds > 0 && bytes > 0 {
		kbps := float64(bytes)*8/(1000*m.DurationSeconds) + 0.5
		if kbps < math.MaxInt {
			m.Bitrate = int(kbps)
		}
	}
}

// takeLengthPrefixed advances through an in-memory comment or picture block.
func takeLengthPrefixed(data *[]byte, order binary.ByteOrder) ([]byte, bool) {
	if len(*data) < 4 {
		return nil, false
	}
	n := order.Uint32(*data)
	if uint64(n) > uint64(len(*data)-4) {
		return nil, false
	}
	value := (*data)[4 : 4+int(n)]
	*data = (*data)[4+int(n):]
	return value, true
}
