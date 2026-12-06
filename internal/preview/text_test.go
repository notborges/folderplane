package preview

import (
	"encoding/binary"
	"errors"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestTextPreviewRejectsBinaryData(t *testing.T) {
	for _, data := range [][]byte{
		[]byte("PK\x03\x04\x00\x00"),
		[]byte("a\xFF\xFE\xFDb"),
		{0xFF, 0xFE, 'a', 0, 0, 0},
	} {
		service := &Service{files: memoryOpener{"file": data}}
		if _, err := service.Text(t.Context(), "s", "file", 0, MaxTextLimit); !errors.Is(err, ErrNotText) {
			t.Fatalf("binary preview: %v", err)
		}
	}
}

func TestTextParts(t *testing.T) {
	tests := []struct {
		name  string
		input string
		limit int
	}{
		{"ASCII", strings.Repeat("line of text\n", 40), 64},
		{"multibyte characters split by limits", strings.Repeat("héllo wörld ✓ 𝄞 ", 30), 7},
		{"limits below one character", strings.Repeat("𝄞é", 10), 1},
		{"UTF-16 with a one-byte limit", "\xFF\xFE" + utf16le(strings.Repeat("𝄞a", 10)), 1},
		{"UTF-8 byte-order mark", "\xEF\xBB\xBF" + strings.Repeat("ünïcode ", 20), 10},
		{"UTF-16LE with surrogate pairs", "\xFF\xFE" + utf16le(strings.Repeat("a𝄞é", 30)), 9},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			service := &Service{files: memoryOpener{"file.txt": []byte(tc.input)}}
			var parts []string
			offset := int64(0)
			for range 1000 {
				part, err := service.Text(t.Context(), "s", "file.txt", offset, tc.limit)
				if err != nil {
					t.Fatal(err)
				}
				if part.Offset < offset {
					t.Fatalf("part starts at %d before requested %d", part.Offset, offset)
				}
				parts = append(parts, part.Text)
				if part.NextOffset == nil {
					break
				}
				if *part.NextOffset <= offset {
					t.Fatalf("no progress from %d", offset)
				}
				offset = *part.NextOffset
			}
			whole, err := service.Text(t.Context(), "s", "file.txt", 0, MaxTextLimit)
			if err != nil {
				t.Fatal(err)
			}
			if got := strings.Join(parts, ""); got != whole.Text {
				t.Fatalf("parts joined to %q, want %q", got, whole.Text)
			}
		})
	}
}

func utf16le(s string) string {
	var out []byte
	for _, unit := range utf16.Encode([]rune(s)) {
		out = binary.LittleEndian.AppendUint16(out, unit)
	}
	return string(out)
}
