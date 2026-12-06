package httpapi

import (
	"fmt"
	"path"
	"strings"
	"unicode/utf8"
)

// contentSecurityPolicy applies to every byte route. If a response is ever
// opened as a document, it runs sandboxed with no script, network or framing.
const contentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'; sandbox"

// inlineTypes is the complete list of formats the browser may display
// directly. The type comes from the extension, never from sniffing the bytes.
var inlineTypes = map[string]string{
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
	".webp": "image/webp", ".avif": "image/avif",
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac",
	".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/opus", ".wav": "audio/wav",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
	".mkv": "video/x-matroska",
	".vtt": "text/vtt; charset=utf-8",
}

// contentPolicy returns the Content-Type and disposition for a file name.
// Everything outside the inline list downloads as an opaque attachment;
// HTML, SVG, XML and scripts must never render on the app's origin. PDF keeps
// its type because the interface reads it with fetch for PDF.js.
func contentPolicy(name string, forceDownload bool) (contentType, disposition string) {
	extension := strings.ToLower(path.Ext(name))
	if inline, ok := inlineTypes[extension]; ok {
		if forceDownload {
			return inline, "attachment"
		}
		return inline, "inline"
	}
	if extension == ".pdf" {
		return "application/pdf", "attachment"
	}
	return "application/octet-stream", "attachment"
}

// contentDisposition follows RFC 6266 with an RFC 8187 UTF-8 filename and an
// ASCII fallback for old clients. Control characters and separators are
// removed so the header cannot be split or point into another folder.
func contentDisposition(disposition, name string) string {
	name = strings.ToValidUTF8(name, "_")
	var fallback, encoded strings.Builder
	for _, r := range name {
		switch {
		case r < 0x20 || r == 0x7f || r == '/' || r == '\\':
			fallback.WriteByte('_')
			encoded.WriteString("_")
			continue
		case r == '"':
			fallback.WriteString(`\"`)
		case r > 0x7e:
			fallback.WriteByte('_')
		default:
			fallback.WriteRune(r)
		}
		var buf [utf8.UTFMax]byte
		for _, b := range buf[:utf8.EncodeRune(buf[:], r)] {
			if isAttrChar(b) {
				encoded.WriteByte(b)
			} else {
				fmt.Fprintf(&encoded, "%%%02X", b)
			}
		}
	}
	if fallback.Len() == 0 {
		return disposition
	}
	return fmt.Sprintf(`%s; filename="%s"; filename*=UTF-8''%s`, disposition, fallback.String(), encoded.String())
}

// isAttrChar reports RFC 8187 attr-char bytes, which need no percent-encoding.
func isAttrChar(b byte) bool {
	switch {
	case 'a' <= b && b <= 'z', 'A' <= b && b <= 'Z', '0' <= b && b <= '9':
		return true
	}
	return strings.IndexByte("!#$&+-.^_`|~", b) >= 0
}
