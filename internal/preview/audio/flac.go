package audio

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"strings"
)

func (p *parser) flac() error {
	var first [38]byte
	if !p.read(4, first[:]) || first[0]&0x7f != 0 || string(first[1:4]) != "\x00\x00\x22" {
		return ErrInvalid
	}
	stream := binary.BigEndian.Uint64(first[14:22])
	rate := stream >> 44
	if rate == 0 {
		return ErrInvalid
	}
	m := &p.metadata
	m.Codec = "FLAC"
	m.SampleRate = int(rate)
	m.Channels = int(stream>>41&7) + 1
	m.BitDepth = int(stream>>36&31) + 1
	m.DurationSeconds = float64(stream&((1<<36)-1)) / float64(rate)

	offset, last := int64(42), first[0]&0x80 != 0
	for !last && p.step() {
		var header [4]byte
		if !p.read(offset, header[:]) {
			return ErrInvalid
		}
		last = header[0]&0x80 != 0
		length := int64(binary.BigEndian.Uint32(header[:]) & 0x00ffffff)
		offset += 4
		if !p.contains(offset, length) {
			return ErrInvalid
		}
		switch header[0] & 0x7f {
		case 4:
			p.comments(p.block(offset, length))
		case 6:
			if !p.front {
				p.picture(p.block(offset, length))
			}
		}
		offset += length
	}
	m.averageBitrate(p.size - offset)
	return nil
}

func (p *parser) comments(data []byte) {
	if _, ok := takeLengthPrefixed(&data, binary.LittleEndian); !ok || len(data) < 4 {
		return
	}
	count := binary.LittleEndian.Uint32(data)
	data = data[4:]
	for range count {
		comment, ok := takeLengthPrefixed(&data, binary.LittleEndian)
		if !ok || !p.step() {
			return
		}
		key, value, found := bytes.Cut(comment, []byte("="))
		if !found || len(key) > 32 {
			continue
		}
		name := strings.ToUpper(string(key))
		if name == "METADATA_BLOCK_PICTURE" && !p.front && base64.StdEncoding.DecodedLen(len(value)) <= maxBlockBytes {
			decoded := make([]byte, base64.StdEncoding.DecodedLen(len(value)))
			if n, err := base64.StdEncoding.Decode(decoded, value); err == nil {
				p.picture(decoded[:n])
			}
		} else if len(value) <= maxTextBytes {
			p.metadata.tag(name, string(value))
		}
	}
}

func (p *parser) picture(data []byte) {
	if len(data) < 4 {
		return
	}
	kind := binary.BigEndian.Uint32(data)
	data = data[4:]
	if _, ok := takeLengthPrefixed(&data, binary.BigEndian); !ok {
		return
	}
	if _, ok := takeLengthPrefixed(&data, binary.BigEndian); !ok || len(data) < 16 {
		return
	}
	data = data[16:] // dimensions and palette size are advisory
	if image, ok := takeLengthPrefixed(&data, binary.BigEndian); ok {
		p.cover(image, kind == 3)
	}
}
