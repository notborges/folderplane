package audio

import "encoding/binary"

func (p *parser) wav() error {
	var riff [4]byte
	if !p.read(4, riff[:]) {
		return ErrInvalid
	}
	end := 8 + int64(binary.LittleEndian.Uint32(riff[:]))
	if end < 12 || end > p.size {
		return ErrInvalid
	}
	var byteRate int64
	var dataSize int64 = -1
	for pos := int64(12); pos < end && p.step(); {
		var header [8]byte
		if end-pos < 8 || !p.read(pos, header[:]) {
			return ErrInvalid
		}
		n := int64(binary.LittleEndian.Uint32(header[4:]))
		pos += 8
		if n > end-pos {
			return ErrInvalid
		}
		switch string(header[:4]) {
		case "fmt ":
			byteRate = p.waveFormat(pos, n)
		case "data":
			if dataSize < 0 {
				dataSize = n
			}
		case "LIST":
			p.waveInfo(pos, n)
		}
		pos += n + n%2
	}
	if byteRate == 0 || dataSize < 0 {
		return ErrInvalid
	}
	p.metadata.DurationSeconds = float64(dataSize) / float64(byteRate)
	p.metadata.Bitrate = int((byteRate*8 + 500) / 1000)
	return nil
}

func (p *parser) waveFormat(pos, n int64) int64 {
	var format [40]byte
	if n < 16 || !p.read(pos, format[:min(n, 40)]) {
		return 0
	}
	kind := binary.LittleEndian.Uint16(format[:])
	m := &p.metadata
	m.Channels = int(binary.LittleEndian.Uint16(format[2:]))
	m.SampleRate = int(binary.LittleEndian.Uint32(format[4:]))
	m.BitDepth = int(binary.LittleEndian.Uint16(format[14:]))
	if m.SampleRate == 0 || m.Channels == 0 {
		return 0
	}
	if kind == 0xfffe && n >= 40 && binary.LittleEndian.Uint16(format[16:]) >= 22 &&
		string(format[26:40]) == "\x00\x00\x00\x00\x10\x00\x80\x00\x00\xaa\x00\x38\x9b\x71" {
		kind = binary.LittleEndian.Uint16(format[24:])
		valid := int(binary.LittleEndian.Uint16(format[18:]))
		if (kind == 1 || kind == 3) && valid > 0 && valid <= m.BitDepth {
			m.BitDepth = valid
		}
	}
	switch kind {
	case 1:
		m.Codec = "PCM"
	case 3:
		m.Codec = "IEEE Float"
	default:
		m.Codec = "WAV"
	}
	return int64(binary.LittleEndian.Uint32(format[8:]))
}

func (p *parser) waveInfo(start, length int64) {
	var kind [4]byte
	if length < 4 || !p.read(start, kind[:]) || string(kind[:]) != "INFO" {
		return
	}
	for pos, end := start+4, start+length; end-pos >= 8 && p.step(); {
		var header [8]byte
		if !p.read(pos, header[:]) {
			return
		}
		n := int64(binary.LittleEndian.Uint32(header[4:]))
		pos += 8
		if n > end-pos {
			return
		}
		key := waveTags[string(header[:4])]
		if key != "" && n <= maxTextBytes {
			p.metadata.tag(key, string(p.block(pos, n)))
		}
		pos += n + n%2
	}
}

var waveTags = map[string]string{
	"INAM": "TITLE", "IART": "ARTIST", "IPRD": "ALBUM", "ITRK": "TRACKNUMBER",
	"IPRT": "TRACKNUMBER", "ICRD": "DATE", "IGNR": "GENRE",
}
