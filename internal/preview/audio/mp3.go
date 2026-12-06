package audio

import (
	"bytes"
	"encoding/binary"
	"strings"
	"unicode/utf16"
)

var id3Tags = map[string]string{
	"TT2": "TITLE", "TIT2": "TITLE", "TP1": "ARTIST", "TPE1": "ARTIST",
	"TAL": "ALBUM", "TALB": "ALBUM", "TP2": "ALBUMARTIST", "TPE2": "ALBUMARTIST",
	"TRK": "TRACKNUMBER", "TRCK": "TRACKNUMBER", "TYE": "YEAR", "TYER": "YEAR",
	"TDRC": "DATE", "TCO": "GENRE", "TCON": "GENRE",
}

func (p *parser) mp3() error {
	var header [10]byte
	offset := int64(0)
	if p.read(0, header[:]) && string(header[:3]) == "ID3" {
		length := syncSafe(header[6:])
		if length < 0 || !p.contains(10, int64(length)) {
			return ErrInvalid
		}
		offset = 10 + int64(length)
		version, flags := header[3], header[5]
		if version == 4 && flags&0x10 != 0 {
			if !p.contains(offset, 10) {
				return ErrInvalid
			}
			offset += 10
		}
		if version >= 2 && version <= 4 && !(version == 2 && flags&0x40 != 0) {
			p.id3(p.block(10, int64(length)), version, flags)
		}
	}

	// Allow bounded resynchronization between a leading tag and the audio.
	data := p.block(offset, min(p.size-offset, 64<<10))
	if len(data) >= 2 && data[0] == 0xff && data[1]&0xf6 == 0xf0 {
		return ErrUnsupported // raw ADTS, outside the MP4 container
	}
	for i := 0; i+4 <= len(data); i++ {
		if i%4096 == 0 && !p.active() {
			break
		}
		frame := mpegFrame(data[i:])
		if frame.rate == 0 || !p.contains(offset+int64(i), int64(frame.length)) {
			continue
		}
		next := i + frame.length
		if i > 0 && next+4 <= len(data) && mpegFrame(data[next:]).rate != frame.rate {
			continue
		}
		p.mp3Details(frame, data[i:min(next, len(data))], offset+int64(i))
		return nil
	}
	return ErrInvalid
}

func (p *parser) id3(data []byte, version, flags byte) {
	if version < 4 && flags&0x80 != 0 {
		data = undoUnsync(data)
	}
	if version >= 3 && flags&0x40 != 0 {
		if len(data) < 4 {
			return
		}
		length := int64(binary.BigEndian.Uint32(data)) + 4
		if version == 4 {
			length = int64(syncSafe(data[:4]))
		}
		if length < 6 || length > int64(len(data)) {
			return
		}
		data = data[length:]
	}
	idLength, headerLength := 4, 10
	if version == 2 {
		idLength, headerLength = 3, 6
	}
	for len(data) >= headerLength && data[0] != 0 && p.step() {
		id := string(data[:idLength])
		var length int64
		switch version {
		case 2:
			length = int64(binary.BigEndian.Uint32(data[2:6]) & 0x00ffffff)
		case 3:
			length = int64(binary.BigEndian.Uint32(data[4:8]))
		case 4:
			length = int64(syncSafe(data[4:8]))
		}
		format := data[headerLength-1]
		data = data[headerLength:]
		if length < 0 || length > int64(len(data)) {
			return
		}
		frame := data[:length]
		data = data[length:]
		key := id3Tags[id]
		isPicture := id == "PIC" || id == "APIC"
		if len(frame) == 0 || (key == "" && !isPicture) {
			continue
		}
		frame = id3FrameData(frame, version, flags, format)
		if len(frame) == 0 {
			continue
		}
		if isPicture {
			p.id3Picture(frame, version)
		} else if len(frame) <= 2*maxTextBytes+3 {
			p.metadata.tag(key, id3Text(frame[0], frame[1:]))
		}
	}
}

func id3FrameData(data []byte, version, tagFlags, format byte) []byte {
	switch version {
	case 3:
		if format&0xc0 != 0 { // compressed or encrypted
			return nil
		}
		if format&0x20 != 0 {
			data = data[1:]
		}
	case 4:
		if format&0x0c != 0 {
			return nil
		}
		if (tagFlags&0x80 != 0 || format&0x02 != 0) && bytes.Contains(data, []byte{0xff, 0}) {
			// Frame sizes in v2.4 refer to on-disk bytes. Compact only this frame.
			data = undoUnsync(data)
		}
		prefix := 0
		if format&0x40 != 0 {
			prefix++
		}
		if format&0x01 != 0 {
			prefix += 4
		}
		if prefix > len(data) {
			return nil
		}
		data = data[prefix:]
	}
	return data
}

func (p *parser) id3Picture(data []byte, version byte) {
	encoding := data[0]
	data = data[1:]
	if encoding > 3 {
		return
	}
	if version == 2 {
		if len(data) < 3 {
			return
		}
		data = data[3:]
	} else {
		_, rest, found := bytes.Cut(data, []byte{0})
		if !found {
			return
		}
		data = rest
	}
	if len(data) < 2 {
		return
	}
	kind := data[0]
	_, image := splitID3Text(encoding, data[1:])
	p.cover(image, kind == 3)
}

func splitID3Text(encoding byte, data []byte) (text, rest []byte) {
	if encoding == 1 || encoding == 2 {
		for i := 0; i+1 < len(data); i += 2 {
			if data[i] == 0 && data[i+1] == 0 {
				return data[:i], data[i+2:]
			}
		}
		return data, nil
	}
	text, rest, _ = bytes.Cut(data, []byte{0})
	return text, rest
}

func id3Text(encoding byte, data []byte) string {
	data, _ = splitID3Text(encoding, data)
	switch encoding {
	case 0:
		var text strings.Builder
		for _, b := range data {
			text.WriteRune(rune(b))
		}
		return text.String()
	case 1, 2:
		var order binary.ByteOrder = binary.BigEndian
		if encoding == 1 {
			if len(data) < 2 {
				return ""
			}
			switch string(data[:2]) {
			case "\xff\xfe":
				order = binary.LittleEndian
			case "\xfe\xff":
			default:
				return ""
			}
			data = data[2:]
		}
		units := make([]uint16, len(data)/2)
		for i := range units {
			units[i] = order.Uint16(data[i*2:])
		}
		return string(utf16.Decode(units))
	case 3:
		return string(data)
	default:
		return ""
	}
}

func syncSafe(data []byte) int {
	value := 0
	for _, b := range data {
		if b&0x80 != 0 {
			return -1
		}
		value = value<<7 | int(b)
	}
	return value
}

func undoUnsync(data []byte) []byte {
	out := data[:0]
	for i := 0; i < len(data); i++ {
		out = append(out, data[i])
		if data[i] == 0xff && i+1 < len(data) && data[i+1] == 0 {
			i++
		}
	}
	return out
}

type mp3Frame struct {
	rate, bitrate, channels, samples, length, xingOffset int
	hasCRC                                               bool
}

var mpeg1Bitrates = [...]int{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0}
var mpeg2Bitrates = [...]int{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0}
var mpegRates = [...]int{44100, 48000, 32000, 0}

func mpegFrame(data []byte) mp3Frame {
	if data[0] != 0xff || data[1]&0xe6 != 0xe2 {
		return mp3Frame{}
	}
	version := data[1] >> 3 & 3
	rate := mpegRates[data[2]>>2&3]
	if version == 1 || rate == 0 {
		return mp3Frame{}
	}
	channels := 2
	if data[3]>>6 == 3 {
		channels = 1
	}
	index := data[2] >> 4
	sideInfo := 32
	bitrate, samples := mpeg1Bitrates[index], 1152
	if version != 3 {
		rate /= 2
		if version == 0 {
			rate /= 2
		}
		bitrate, samples, sideInfo = mpeg2Bitrates[index], 576, 17
	}
	if bitrate == 0 {
		return mp3Frame{}
	}
	if channels == 1 {
		sideInfo = 17
		if version != 3 {
			sideInfo = 9
		}
	}
	length := samples/8*1000*bitrate/rate + int(data[2]>>1&1)
	return mp3Frame{rate, bitrate, channels, samples, length, 4 + sideInfo, data[1]&1 == 0}
}

func (p *parser) mp3Details(frame mp3Frame, data []byte, start int64) {
	m := &p.metadata
	m.Codec, m.SampleRate, m.Channels = "MP3", frame.rate, frame.channels
	mediaBytes := p.size - start
	var tag [3]byte
	if mediaBytes >= 128 && p.read(p.size-128, tag[:]) && string(tag[:]) == "TAG" {
		mediaBytes -= 128
	}
	frames, declaredBytes := xing(data, frame.xingOffset)
	if frames == 0 && frame.hasCRC {
		frames, declaredBytes = xing(data, frame.xingOffset+2)
	}
	if frames == 0 && len(data) >= 54 && string(data[36:40]) == "VBRI" {
		declaredBytes = int64(binary.BigEndian.Uint32(data[46:50]))
		frames = binary.BigEndian.Uint32(data[50:54])
	}
	if frames > 0 {
		m.DurationSeconds = float64(frames) * float64(frame.samples) / float64(frame.rate)
		if declaredBytes > 0 && declaredBytes <= mediaBytes {
			mediaBytes = declaredBytes
		}
		m.averageBitrate(mediaBytes)
	} else {
		m.Bitrate = frame.bitrate
		m.DurationSeconds = float64(mediaBytes) * 8 / float64(frame.bitrate*1000)
	}
}

func xing(data []byte, offset int) (frames uint32, size int64) {
	if len(data)-offset < 12 {
		return 0, 0
	}
	header := data[offset:]
	if string(header[:4]) != "Xing" && string(header[:4]) != "Info" {
		return 0, 0
	}
	flags := binary.BigEndian.Uint32(header[4:8])
	if flags&1 != 0 {
		frames = binary.BigEndian.Uint32(header[8:12])
		if flags&2 != 0 && len(header) >= 16 {
			size = int64(binary.BigEndian.Uint32(header[12:16]))
		}
	}
	return frames, size
}
