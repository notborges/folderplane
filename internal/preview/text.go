package preview

import (
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	DefaultTextLimit = 256 << 10
	MaxTextLimit     = 1 << 20
	// MinTextLimit holds any UTF-8 character or UTF-16 surrogate pair.
	MinTextLimit = utf8.UTFMax
)

type Text struct {
	Path      string `json:"path"`
	Text      string `json:"text"`
	Truncated bool   `json:"truncated"`
	Encoding  string `json:"encoding"`
	Size      int64  `json:"size"`
	// Offset is the byte where Text starts; NextOffset is where the following
	// part starts, or nil once the end of the file was read.
	Offset     int64  `json:"offset"`
	NextOffset *int64 `json:"nextOffset"`
}

// Text reads at most limit bytes of a file from offset and decodes them for
// display. Reading from a returned NextOffset continues on a character
// boundary, so a large file can be shown part by part. Limits below one
// whole character are raised, so every part moves forward.
func (s *Service) Text(ctx context.Context, sourceID, path string, offset int64, limit int) (Text, error) {
	limit = min(max(limit, MinTextLimit), MaxTextLimit)
	file, err := s.files.OpenFile(ctx, sourceID, path)
	if err != nil {
		return Text{}, err
	}
	defer file.Content.Close()
	var head [3]byte
	n, _ := io.ReadFull(file.Content, head[:])
	encoding, bom := byteOrderMark(head[:n])
	start := max(offset, bom)
	if encoding != "utf-8" && (start-bom)%2 != 0 {
		start++
	}
	if _, err := file.Content.Seek(start, io.SeekStart); err != nil {
		return Text{}, ErrNotText
	}
	// One extra byte tells a part that ends the file from a longer one.
	data, err := io.ReadAll(io.LimitReader(file.Content, int64(limit)+1))
	if err != nil {
		return Text{}, ErrNotText
	}
	truncated := len(data) > limit
	if truncated {
		data = data[:limit]
	}
	if encoding == "utf-8" && start > 0 {
		// A caller-chosen offset may land inside a character.
		for skip := 0; skip < utf8.UTFMax-1 && len(data) > 0 && !utf8.RuneStart(data[0]); skip++ {
			data = data[1:]
			start++
		}
	}
	text, used, err := decode(data, encoding, truncated)
	if err != nil {
		return Text{}, err
	}
	result := Text{Path: path, Text: text, Truncated: truncated, Encoding: encoding, Size: file.Size, Offset: start}
	if truncated {
		result.NextOffset = new(start + int64(used))
	}
	return result, nil
}

func byteOrderMark(head []byte) (encoding string, length int64) {
	switch {
	case bytes.HasPrefix(head, []byte{0xEF, 0xBB, 0xBF}):
		return "utf-8", 3
	case bytes.HasPrefix(head, []byte{0xFF, 0xFE}):
		return "utf-16le", 2
	case bytes.HasPrefix(head, []byte{0xFE, 0xFF}):
		return "utf-16be", 2
	}
	return "utf-8", 0
}

// decode returns the text and how many bytes of data it used. When the input
// was cut at the limit, a character split by the cut is left for the next
// part rather than reported as invalid.
func decode(data []byte, encoding string, truncated bool) (string, int, error) {
	switch encoding {
	case "utf-16le":
		return decodeUTF16(data, binary.LittleEndian, truncated)
	case "utf-16be":
		return decodeUTF16(data, binary.BigEndian, truncated)
	}
	return decodeUTF8(data, truncated)
}

func decodeUTF8(data []byte, truncated bool) (string, int, error) {
	if truncated {
		for i := len(data) - 1; i >= max(0, len(data)-utf8.UTFMax); i-- {
			if utf8.RuneStart(data[i]) {
				if !utf8.FullRune(data[i:]) {
					data = data[:i]
				}
				break
			}
		}
	}
	used := len(data)
	if bytes.IndexByte(data, 0) >= 0 {
		return "", 0, ErrNotText
	}
	if utf8.Valid(data) {
		return string(data), used, nil
	}
	var text strings.Builder
	total, invalid := len(data), 0
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r == utf8.RuneError && size == 1 {
			invalid++
		}
		text.WriteRune(r)
		data = data[size:]
	}
	if tooManyInvalid(invalid, total) {
		return "", 0, ErrNotText
	}
	return text.String(), used, nil
}

func decodeUTF16(data []byte, order binary.ByteOrder, truncated bool) (string, int, error) {
	units := make([]uint16, len(data)/2)
	for i := range units {
		units[i] = order.Uint16(data[2*i:])
	}
	if truncated && len(units) > 0 && utf16.IsSurrogate(rune(units[len(units)-1])) && units[len(units)-1] < 0xDC00 {
		units = units[:len(units)-1]
	}
	runes := utf16.Decode(units)
	invalid := 0
	for _, r := range runes {
		switch r {
		case 0:
			return "", 0, ErrNotText
		case utf8.RuneError:
			invalid++
		}
	}
	if tooManyInvalid(invalid, len(runes)) {
		return "", 0, ErrNotText
	}
	return string(runes), 2 * len(units), nil
}

// A stray invalid sequence (a legacy-encoded name in a log, say) is tolerated
// and shown as U+FFFD; more than 1% suggests binary or another encoding.
func tooManyInvalid(invalid, total int) bool {
	return invalid > 0 && invalid*100 > total
}
