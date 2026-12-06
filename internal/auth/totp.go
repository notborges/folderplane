package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"time"
)

// totp follows RFC 6238's SHA-256 variant. The verifier consumes counters in a transaction.
func totp(seed []byte, counter int64) string {
	var moving [8]byte
	binary.BigEndian.PutUint64(moving[:], uint64(counter))
	mac := hmac.New(sha256.New, seed)
	mac.Write(moving[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 15
	n := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	return fmt.Sprintf("%06d", n%1_000_000)
}

func matchOTP(seed []byte, code string, now time.Time, last int64) (int64, bool) {
	if len(code) != 6 {
		return 0, false
	}
	current := now.Unix() / 30
	for _, counter := range []int64{current, current - 1, current + 1} {
		if counter > last && subtle.ConstantTimeCompare([]byte(totp(seed, counter)), []byte(code)) == 1 {
			return counter, true
		}
	}
	return 0, false
}

func factorURI(username string, seed []byte) (string, string) {
	secret := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(seed)
	query := url.Values{"secret": {secret}, "issuer": {"Folderplane"}, "algorithm": {"SHA256"}, "digits": {"6"}, "period": {"30"}}
	return secret, "otpauth://totp/" + url.PathEscape("Folderplane:"+username) + "?" + query.Encode()
}
