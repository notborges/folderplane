package audio

import (
	"encoding/binary"
	"math"
	"unicode/utf16"
)

type mp4Box struct {
	kind       string
	start, end int64 // payload bounds
}

func isMP4Box(kind string) bool {
	switch kind {
	case "ftyp", "moov", "mdat", "free", "skip", "wide":
		return true
	}
	return false
}

// nextBox confines each declared length to its parent, including extended
// lengths and boxes that consume the remainder of their parent.
func (p *parser) nextBox(pos *int64, end int64) (mp4Box, bool) {
	if *pos == end || !p.step() {
		return mp4Box{}, false
	}
	var header [16]byte
	if end-*pos < 8 || !p.read(*pos, header[:8]) {
		p.invalidBox()
		return mp4Box{}, false
	}
	size := uint64(binary.BigEndian.Uint32(header[:4]))
	headerSize := int64(8)
	switch size {
	case 0:
		size = uint64(end - *pos)
	case 1:
		if end-*pos < 16 || !p.read(*pos+8, header[8:]) {
			p.invalidBox()
			return mp4Box{}, false
		}
		size = binary.BigEndian.Uint64(header[8:])
		headerSize = 16
	}
	if size < uint64(headerSize) || size > uint64(end-*pos) {
		p.invalidBox()
		return mp4Box{}, false
	}
	box := mp4Box{string(header[4:8]), *pos + headerSize, *pos + int64(size)}
	*pos = box.end
	return box, true
}

func (p *parser) invalidBox() {
	if p.err == nil {
		p.err = ErrInvalid
	}
}

func (p *parser) mp4() error {
	movie, ok := p.mp4Child(mp4Box{end: p.size}, "moov")
	if !ok {
		return ErrInvalid
	}
	p.movie(movie)
	if p.metadata.Codec == "" {
		return ErrUnsupported
	}
	return nil
}

func (p *parser) movie(movie mp4Box) {
	var track Metadata
	var movieDuration float64
	for pos := movie.start; ; {
		box, ok := p.nextBox(&pos, movie.end)
		if !ok {
			break
		}
		switch box.kind {
		case "mvhd":
			movieDuration = p.mp4Duration(box)
		case "trak":
			if track.Codec == "" {
				track = p.mp4Track(box)
			}
		case "udta":
			for childPos := box.start; ; {
				child, ok := p.nextBox(&childPos, box.end)
				if !ok {
					break
				}
				if child.kind == "meta" {
					p.mp4Meta(child)
				}
			}
		case "meta":
			p.mp4Meta(box)
		}
	}
	if track.DurationSeconds == 0 {
		track.DurationSeconds = movieDuration
	}
	m := &p.metadata
	m.DurationSeconds, m.Codec = track.DurationSeconds, track.Codec
	m.SampleRate, m.BitDepth, m.Channels, m.Bitrate = track.SampleRate, track.BitDepth, track.Channels, track.Bitrate
}

func (p *parser) mp4Track(track mp4Box) Metadata {
	media, ok := p.mp4Child(track, "mdia")
	if !ok {
		return Metadata{}
	}
	var audioTrack bool
	var duration float64
	var mediaInfo mp4Box
	for pos := media.start; ; {
		box, ok := p.nextBox(&pos, media.end)
		if !ok {
			break
		}
		switch box.kind {
		case "hdlr":
			var header [12]byte
			audioTrack = box.end-box.start >= 12 && p.read(box.start, header[:]) && string(header[8:]) == "soun"
		case "mdhd":
			duration = p.mp4Duration(box)
		case "minf":
			mediaInfo = box
		}
	}
	if !audioTrack {
		return Metadata{}
	}
	table, ok := p.mp4Child(mediaInfo, "stbl")
	if !ok {
		return Metadata{}
	}
	description, ok := p.mp4Child(table, "stsd")
	if !ok {
		return Metadata{}
	}
	trackInfo := p.mp4Samples(description)
	trackInfo.DurationSeconds = duration
	return trackInfo
}

func (p *parser) mp4Child(parent mp4Box, kind string) (mp4Box, bool) {
	for pos := parent.start; ; {
		child, ok := p.nextBox(&pos, parent.end)
		if !ok || child.kind == kind {
			return child, ok
		}
	}
}

func (p *parser) mp4Duration(box mp4Box) float64 {
	var header [32]byte
	length := min(box.end-box.start, int64(len(header)))
	if length < 20 || !p.read(box.start, header[:length]) {
		return 0
	}
	var rate uint32
	var duration uint64
	switch header[0] {
	case 0:
		rate = binary.BigEndian.Uint32(header[12:])
		d := binary.BigEndian.Uint32(header[16:])
		if d == math.MaxUint32 {
			return 0
		}
		duration = uint64(d)
	case 1:
		if length < 32 {
			return 0
		}
		rate = binary.BigEndian.Uint32(header[20:])
		duration = binary.BigEndian.Uint64(header[24:])
	}
	if rate == 0 || duration == math.MaxUint64 {
		return 0
	}
	return float64(duration) / float64(rate)
}

func (p *parser) mp4Samples(description mp4Box) Metadata {
	var header [8]byte
	if description.end-description.start < 8 || !p.read(description.start, header[:]) {
		return Metadata{}
	}
	pos := description.start + 8
	for range binary.BigEndian.Uint32(header[4:]) {
		entry, ok := p.nextBox(&pos, description.end)
		if !ok {
			break
		}
		if entry.kind == "mp4a" || entry.kind == "alac" {
			if format := p.mp4AudioEntry(entry); format.Codec != "" {
				return format
			}
		}
	}
	return Metadata{}
}

func (p *parser) mp4AudioEntry(entry mp4Box) Metadata {
	var fields [64]byte
	length := min(entry.end-entry.start, int64(len(fields)))
	if length < 28 || !p.read(entry.start, fields[:length]) {
		return Metadata{}
	}
	m := Metadata{
		Codec:      "AAC",
		Channels:   int(binary.BigEndian.Uint16(fields[16:])),
		SampleRate: int(binary.BigEndian.Uint32(fields[24:]) >> 16),
	}
	bits := int(binary.BigEndian.Uint16(fields[18:]))
	children := int64(28)
	switch binary.BigEndian.Uint16(fields[8:]) {
	case 0:
	case 1:
		children = 44
	case 2:
		children = 64
		if length < children {
			return Metadata{}
		}
		rate := math.Float64frombits(binary.BigEndian.Uint64(fields[32:]))
		if rate > 0 && rate <= math.MaxUint32 {
			m.SampleRate = int(rate)
		}
		m.Channels = int(binary.BigEndian.Uint32(fields[40:]))
		bits = int(binary.BigEndian.Uint32(fields[48:]))
	default:
		return Metadata{}
	}
	if entry.end-entry.start < children {
		return Metadata{}
	}
	if entry.kind == "alac" {
		m.Codec, m.BitDepth = "ALAC", bits
	}
	entry.start += children
	p.mp4AudioConfig(&m, entry, true)
	return m
}

func (p *parser) mp4AudioConfig(m *Metadata, parent mp4Box, allowWave bool) {
	for pos := parent.start; ; {
		box, ok := p.nextBox(&pos, parent.end)
		if !ok {
			return
		}
		var fields [28]byte
		switch box.kind {
		case "alac":
			if m.Codec == "ALAC" && box.end-box.start >= 28 && p.read(box.start, fields[:]) {
				m.BitDepth = int(fields[9])
				m.Channels = int(fields[13])
				m.Bitrate = kbps(binary.BigEndian.Uint32(fields[20:]))
				m.SampleRate = int(binary.BigEndian.Uint32(fields[24:]))
			}
		case "btrt":
			if m.Bitrate == 0 && box.end-box.start >= 12 && p.read(box.start, fields[:12]) {
				m.Bitrate = kbps(binary.BigEndian.Uint32(fields[8:]))
			}
		case "esds":
			if m.Codec == "AAC" && box.end-box.start > 4 && box.end-box.start <= maxTextBytes {
				parseESDS(m, p.block(box.start+4, box.end-box.start-4))
			}
		case "wave":
			if allowWave {
				p.mp4AudioConfig(m, box, false)
			}
		}
	}
}

func kbps(bitsPerSecond uint32) int {
	return int((int64(bitsPerSecond) + 500) / 1000)
}

// An ES descriptor wraps a decoder configuration and may carry optional
// dependency, URL and OCR fields before that configuration.
func parseESDS(m *Metadata, data []byte) {
	if len(data) > 0 && data[0] == 3 {
		es := mp4Descriptor(data, 3)
		if len(es) < 3 {
			return
		}
		flags := es[2]
		skip := 3
		if flags&0x80 != 0 {
			skip += 2
		}
		if flags&0x40 != 0 {
			if skip >= len(es) {
				return
			}
			skip += 1 + int(es[skip])
		}
		if flags&0x20 != 0 {
			skip += 2
		}
		if skip > len(es) {
			return
		}
		data = es[skip:]
	}
	config := mp4Descriptor(data, 4)
	if len(config) < 13 {
		return
	}
	switch config[0] {
	case 0x40, 0x66, 0x67, 0x68:
		if average := kbps(binary.BigEndian.Uint32(config[9:])); average > 0 {
			m.Bitrate = average
		}
		// The ISO sample entry can carry a default channel count of two.
		// For indexed frequencies the AAC configuration identifies the
		// real channel layout. Layout zero is defined in the audio stream.
		asc := mp4Descriptor(config[13:], 5)
		if len(asc) >= 2 && asc[0]>>3 != 31 {
			frequency := (asc[0]&7)<<1 | asc[1]>>7
			if frequency == 15 {
				return
			}
			if int(frequency) < len(aacRates) {
				rate := aacRates[frequency]
				if m.SampleRate == 0 || rate >= 65536 {
					m.SampleRate = rate
				}
			}
			channels := (asc[1] >> 3) & 15
			if channels == 7 {
				m.Channels = 8
			} else if channels > 0 && channels < 7 {
				m.Channels = int(channels)
			}
		}
	default:
		m.Codec = ""
	}
}

var aacRates = [...]int{96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350}

func mp4Descriptor(data []byte, tag byte) []byte {
	if len(data) < 2 || data[0] != tag {
		return nil
	}
	length := 0
	for i, b := range data[1:min(len(data), 5)] {
		length = length<<7 | int(b&0x7f)
		start := i + 2
		if b&0x80 == 0 && length <= len(data)-start {
			return data[start : start+length]
		}
		if b&0x80 == 0 {
			break
		}
	}
	return nil
}

func (p *parser) mp4Meta(meta mp4Box) {
	if meta.end-meta.start < 4 {
		return
	}
	meta.start += 4 // metadata FullBox version and flags
	list, ok := p.mp4Child(meta, "ilst")
	if !ok {
		return
	}
	for pos := list.start; ; {
		item, ok := p.nextBox(&pos, list.end)
		if !ok {
			return
		}
		key := mp4Tags[item.kind]
		if key == "" && item.kind != "trkn" && item.kind != "covr" {
			continue
		}
		for childPos := item.start; ; {
			data, ok := p.nextBox(&childPos, item.end)
			if !ok {
				break
			}
			if data.kind != "data" || data.end-data.start < 8 {
				continue
			}
			start := data.start + 8 // type and locale
			length := data.end - start
			switch item.kind {
			case "covr":
				if p.artwork == nil {
					p.cover(p.block(start, length), false)
				}
			case "trkn":
				var track [4]byte
				if p.metadata.Track == 0 && length >= 4 && p.read(start, track[:]) {
					p.metadata.Track = int(binary.BigEndian.Uint16(track[2:]))
				}
			default:
				if length <= maxTextBytes {
					var dataType [4]byte
					if p.read(data.start, dataType[:]) {
						raw := p.block(start, length)
						p.metadata.tag(key, mp4Text(raw, binary.BigEndian.Uint32(dataType[:])&0x00ffffff))
					}
				}
			}
		}
	}
}

func mp4Text(data []byte, kind uint32) string {
	if kind != 2 {
		return string(data)
	}
	units := make([]uint16, len(data)/2)
	for i := range units {
		units[i] = binary.BigEndian.Uint16(data[i*2:])
	}
	if len(units) > 0 && units[0] == 0xfeff {
		units = units[1:]
	}
	return string(utf16.Decode(units))
}

var mp4Tags = map[string]string{
	"\xa9nam": "TITLE", "\xa9ART": "ARTIST", "\xa9alb": "ALBUM",
	"aART": "ALBUMARTIST", "\xa9day": "DATE", "\xa9gen": "GENRE",
}
