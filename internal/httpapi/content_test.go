package httpapi

import "testing"

func TestContentDispositionCannotBeSplitOrRedirected(t *testing.T) {
	for name, want := range map[string]string{
		"plain.txt":         `attachment; filename="plain.txt"; filename*=UTF-8''plain.txt`,
		"a\r\nSet-Cookie:x": `attachment; filename="a__Set-Cookie:x"; filename*=UTF-8''a__Set-Cookie%3Ax`,
		`back\slash 100%`:   `attachment; filename="back_slash 100%"; filename*=UTF-8''back_slash%20100%25`,
		"日本.txt":            `attachment; filename="__.txt"; filename*=UTF-8''%E6%97%A5%E6%9C%AC.txt`,
		"bad\xffbyte":       `attachment; filename="bad_byte"; filename*=UTF-8''bad_byte`,
		"":                  `attachment`,
	} {
		if got := contentDisposition("attachment", name); got != want {
			t.Errorf("%q:\n got %s\nwant %s", name, got, want)
		}
	}
}
