package files

import (
	"strconv"
	"strings"
	"unicode/utf8"
)

// MaxNameBytes is the longest name most filesystems take, ext4 and SMB among them.
const MaxNameBytes = 255

// ReservedPrefix marks names the server keeps for itself, such as a source's trash.
const ReservedPrefix = ".filecanvas-"

// NameError says why a new name was refused, in words fit for the interface.
type NameError struct{ Reason string }

func (e *NameError) Error() string { return "invalid file name: " + e.Reason }
func (e *NameError) Unwrap() error { return ErrInvalidName }

// CheckName validates a name for a new or renamed item. Sources are often
// SMB shares used from Windows and macOS too, so names those clients can't
// hold are refused as well as the ones Unix can't.
func CheckName(name string) error {
	refuse := func(reason string) error { return &NameError{Reason: reason} }
	switch {
	case name == "":
		return refuse("A name can't be empty.")
	case name == "." || name == "..":
		return refuse("“.” and “..” aren't names.")
	case len(name) > MaxNameBytes:
		return refuse("That name is too long.")
	case !utf8.ValidString(name):
		return refuse("That name isn't valid text.")
	case strings.TrimSpace(name) != name:
		return refuse("A name can't start or end with a space.")
	case strings.HasSuffix(name, "."):
		return refuse("A name can't end with a full stop.")
	case strings.HasPrefix(strings.ToLower(name), ReservedPrefix):
		return refuse("Names starting with “" + ReservedPrefix + "” are kept for Folderplane.")
	}
	for _, r := range name {
		switch {
		case r == '/' || r == '\\':
			return refuse("A name can't contain “/” or “\\”.")
		case r < 0x20 || r == 0x7f:
			return refuse("A name can't contain control characters.")
		case strings.ContainsRune(`<>:"|?*`, r):
			return refuse(`A name can't contain < > : " | ? or *.`)
		}
	}
	stem, _, _ := strings.Cut(strings.ToUpper(name), ".")
	if reservedDevice(stem) {
		return refuse("“" + stem + "” is reserved by Windows.")
	}
	return nil
}

func reservedDevice(stem string) bool {
	switch stem {
	case "CON", "PRN", "AUX", "NUL":
		return true
	}
	if len(stem) == 4 && (strings.HasPrefix(stem, "COM") || strings.HasPrefix(stem, "LPT")) {
		return stem[3] >= '0' && stem[3] <= '9'
	}
	return false
}

// CopyError names the item inside a copy that can't be copied, and why.
type CopyError struct {
	Path   string // relative to the source
	Reason string
}

func (e *CopyError) Error() string { return "cannot copy " + e.Path + ": " + e.Reason }
func (e *CopyError) Unwrap() error { return ErrNotCopyable }

// UniqueName returns name if no item in taken has it (ignoring case, as SMB
// shares do), else "name 2.ext", "name 3.ext"… as the web client numbers.
func UniqueName(name string, taken []string, folder bool) string {
	used := make(map[string]bool, len(taken))
	for _, item := range taken {
		used[strings.ToLower(item)] = true
	}
	if !used[strings.ToLower(name)] {
		return name
	}
	stem, extension := name, ""
	if dot := strings.LastIndex(name, "."); !folder && dot > 0 {
		stem, extension = name[:dot], name[dot:]
	}
	root, start := stem, 2
	if space := strings.LastIndex(stem, " "); space > 0 {
		if n, err := strconv.Atoi(stem[space+1:]); err == nil && n > 0 && stem[space+1] != '0' {
			root, start = stem[:space], n+1
		}
	}
	for n := start; ; n++ {
		candidate := root + " " + strconv.Itoa(n) + extension
		if !used[strings.ToLower(candidate)] {
			return candidate
		}
	}
}
