package preview

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"strings"
)

// jpegOrientation returns the EXIF Orientation (1–8) of a JPEG stream, or 1
// when there is none.
func jpegOrientation(r io.Reader) int {
	if tiff := jpegExif(r); tiff != nil {
		if orientation := tiffOrientation(tiff); orientation != 0 {
			return orientation
		}
	}
	return 1
}

// jpegExif returns the TIFF structure of a JPEG's first EXIF segment, or nil.
// Only the marker segments before the image data are read.
func jpegExif(r io.Reader) []byte {
	br := bufio.NewReader(r)
	var soi [2]byte
	if _, err := io.ReadFull(br, soi[:]); err != nil || soi != [2]byte{0xFF, 0xD8} {
		return nil
	}
	for {
		marker, err := nextMarker(br)
		if err != nil {
			return nil
		}
		switch {
		case marker == 0xD9 || marker == 0xDA: // end of image, start of scan
			return nil
		case marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7): // no payload
			continue
		}
		var length [2]byte
		if _, err := io.ReadFull(br, length[:]); err != nil {
			return nil
		}
		size := int(binary.BigEndian.Uint16(length[:])) - 2
		if size < 0 {
			return nil
		}
		if marker != 0xE1 {
			if _, err := br.Discard(size); err != nil {
				return nil
			}
			continue
		}
		segment := make([]byte, size)
		if _, err := io.ReadFull(br, segment); err != nil {
			return nil
		}
		if tiff, ok := bytes.CutPrefix(segment, []byte("Exif\x00\x00")); ok {
			return tiff
		}
	}
}

// nextMarker skips fill bytes and returns the code after 0xFF.
func nextMarker(br *bufio.Reader) (byte, error) {
	b, err := br.ReadByte()
	if err != nil {
		return 0, err
	}
	if b != 0xFF {
		return 0, io.ErrUnexpectedEOF
	}
	for b == 0xFF {
		if b, err = br.ReadByte(); err != nil {
			return 0, err
		}
	}
	return b, nil
}

func tiffOrientation(tiff []byte) int {
	t, ok := newTIFF(tiff)
	if !ok {
		return 0
	}
	if value, ok := t.integer(t.directory(t.firstIFD()), tagOrientation); ok && value >= 1 && value <= 8 {
		return int(value)
	}
	return 0
}

// Exif holds the camera details shown in an image's info panel. Location
// tags are deliberately not read.
type Exif struct {
	Make            string   `json:"make,omitempty"`
	Model           string   `json:"model,omitempty"`
	LensModel       string   `json:"lensModel,omitempty"`
	TakenAt         string   `json:"takenAt,omitempty"`
	ExposureTime    *float64 `json:"exposureTime,omitempty"`
	FNumber         *float64 `json:"fNumber,omitempty"`
	ISO             *int     `json:"iso,omitempty"`
	FocalLength     *float64 `json:"focalLength,omitempty"`
	FocalLength35mm *int     `json:"focalLength35mm,omitempty"`
	Orientation     int      `json:"-"`
}

const (
	tagMake             = 0x010F
	tagModel            = 0x0110
	tagOrientation      = 0x0112
	tagDateTime         = 0x0132
	tagExifIFD          = 0x8769
	tagExposureTime     = 0x829A
	tagFNumber          = 0x829D
	tagISO              = 0x8827
	tagDateTimeOriginal = 0x9003
	tagOffsetOriginal   = 0x9011
	tagFocalLength      = 0x920A
	tagFocalLength35mm  = 0xA405
	tagLensModel        = 0xA434
)

func parseExif(tiff []byte) Exif {
	t, ok := newTIFF(tiff)
	if !ok {
		return Exif{}
	}
	ifd0 := t.directory(t.firstIFD())
	var details map[uint16]tiffEntry
	if offset, ok := t.integer(ifd0, tagExifIFD); ok {
		details = t.directory(uint64(offset))
	}
	exif := Exif{
		Make:      t.text(ifd0, tagMake),
		Model:     t.text(ifd0, tagModel),
		LensModel: t.text(details, tagLensModel),
	}
	if orientation, ok := t.integer(ifd0, tagOrientation); ok && orientation >= 1 && orientation <= 8 {
		exif.Orientation = int(orientation)
	}
	taken := t.text(details, tagDateTimeOriginal)
	if taken == "" {
		taken = t.text(ifd0, tagDateTime)
	}
	exif.TakenAt = exifTime(taken, t.text(details, tagOffsetOriginal))
	exif.ExposureTime = t.rational(details, tagExposureTime)
	exif.FNumber = t.rational(details, tagFNumber)
	exif.FocalLength = t.rational(details, tagFocalLength)
	if iso, ok := t.integer(details, tagISO); ok && iso > 0 {
		exif.ISO = new(int(iso))
	}
	if focal, ok := t.integer(details, tagFocalLength35mm); ok && focal > 0 {
		exif.FocalLength35mm = new(int(focal))
	}
	return exif
}

// exifTime turns "2024:05:01 14:03:09" (and an optional "+02:00") into an
// RFC 3339 local time. Without an offset the time has no zone, as the camera
// recorded it.
func exifTime(value, offset string) string {
	if !matchesPattern(value, "dddd:dd:dd dd:dd:dd") || strings.HasPrefix(value, "0000") {
		return ""
	}
	local := value[:4] + "-" + value[5:7] + "-" + value[8:10] + "T" + value[11:]
	if matchesPattern(offset, "+dd:dd") {
		return local + offset
	}
	return local
}

// matchesPattern reports whether value has pattern's shape: 'd' stands for
// any digit, '+' for a sign, and every other character for itself.
func matchesPattern(value, pattern string) bool {
	if len(value) != len(pattern) {
		return false
	}
	for i := range len(pattern) {
		c := value[i]
		switch pattern[i] {
		case 'd':
			if c < '0' || c > '9' {
				return false
			}
		case '+':
			if c != '+' && c != '-' {
				return false
			}
		default:
			if c != pattern[i] {
				return false
			}
		}
	}
	return true
}

type tiffEntry struct {
	kind   uint16
	count  uint64
	offset uint64 // of the value within the TIFF data
}

// tiffData reads TIFF directories. Offsets and counts come from the file, so
// every range is checked as 64-bit values that a hostile file can't wrap.
type tiffData struct {
	data  []byte
	order binary.ByteOrder
}

func newTIFF(data []byte) (tiffData, bool) {
	if len(data) < 8 {
		return tiffData{}, false
	}
	t := tiffData{data: data}
	switch string(data[:2]) {
	case "II":
		t.order = binary.LittleEndian
	case "MM":
		t.order = binary.BigEndian
	default:
		return tiffData{}, false
	}
	return t, t.order.Uint16(data[2:]) == 42
}

func (t tiffData) firstIFD() uint64 { return uint64(t.order.Uint32(t.data[4:])) }

// Directories with more entries than this are treated as corrupt.
const maxIFDEntries = 512

func (t tiffData) directory(offset uint64) map[uint16]tiffEntry {
	length := uint64(len(t.data))
	if offset == 0 || offset+2 > length {
		return nil
	}
	count := uint64(t.order.Uint16(t.data[offset:]))
	if count > maxIFDEntries {
		return nil
	}
	entries := make(map[uint16]tiffEntry, count)
	for i := range count {
		at := offset + 2 + i*12
		if at+12 > length {
			break
		}
		kind := t.order.Uint16(t.data[at+2:])
		size, known := tiffTypeSizes[kind]
		if !known {
			continue
		}
		e := tiffEntry{kind: kind, count: uint64(t.order.Uint32(t.data[at+4:])), offset: at + 8}
		if total := e.count * size; total > 4 {
			e.offset = uint64(t.order.Uint32(t.data[at+8:]))
			if e.count > length || e.offset+total > length {
				continue
			}
		}
		entries[t.order.Uint16(t.data[at:])] = e
	}
	return entries
}

const (
	tiffByte      = 1
	tiffASCII     = 2
	tiffShort     = 3
	tiffLong      = 4
	tiffRational  = 5
	tiffUndefined = 7
)

var tiffTypeSizes = map[uint16]uint64{tiffByte: 1, tiffASCII: 1, tiffShort: 2, tiffLong: 4, tiffRational: 8, tiffUndefined: 1}

func (t tiffData) integer(ifd map[uint16]tiffEntry, tag uint16) (uint32, bool) {
	e, ok := ifd[tag]
	if !ok || e.count < 1 {
		return 0, false
	}
	switch e.kind {
	case tiffShort:
		return uint32(t.order.Uint16(t.data[e.offset:])), true
	case tiffLong:
		return t.order.Uint32(t.data[e.offset:]), true
	}
	return 0, false
}

func (t tiffData) rational(ifd map[uint16]tiffEntry, tag uint16) *float64 {
	e, ok := ifd[tag]
	if !ok || e.kind != tiffRational || e.count < 1 {
		return nil
	}
	numerator := t.order.Uint32(t.data[e.offset:])
	denominator := t.order.Uint32(t.data[e.offset+4:])
	if numerator == 0 || denominator == 0 {
		return nil
	}
	value := float64(numerator) / float64(denominator)
	return new(math.Round(value*1e6) / 1e6)
}

// Camera strings are padded with NULs and spaces, and some aren't valid text.
const maxTextTag = 128

func (t tiffData) text(ifd map[uint16]tiffEntry, tag uint16) string {
	e, ok := ifd[tag]
	if !ok || (e.kind != tiffASCII && e.kind != tiffUndefined) {
		return ""
	}
	raw := t.data[e.offset : e.offset+min(e.count, maxTextTag)]
	if end := bytes.IndexByte(raw, 0); end >= 0 {
		raw = raw[:end]
	}
	value := strings.TrimSpace(strings.ToValidUTF8(string(raw), ""))
	return strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7F {
			return -1
		}
		return r
	}, value)
}
