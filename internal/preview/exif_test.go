package preview

import "testing"

func TestParseExifRejectsBadData(t *testing.T) {
	for _, data := range [][]byte{
		nil,
		[]byte("JFIF\x00\x00\x00\x00\x00"),
		[]byte("II*\x00\xFF\xFF\xFF\x7F"), // IFD offset outside the input
		[]byte("II*\x00\x08\x00\x00\x00\xff\xff"), // truncated entry table
		// One ASCII field with an overflowing count and out-of-bounds offset.
		{0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x0f, 1, 2, 0, 0xff, 0xff, 0xff, 0xff, 0xf0, 0xff, 0xff, 0xff},
	} {
		if exif := parseExif(data); exif.Make != "" || exif.TakenAt != "" {
			t.Fatalf("malformed metadata was read: %+v", exif)
		}
	}
}
