package audio

import (
	"bytes"
	"encoding/binary"
)

const oggTailBytes = 256 << 10

type oggPage struct {
	flags  byte
	serial uint32
	laces  []byte
	body   []byte
}

func (p *parser) oggPage(offset int64) (oggPage, int64, bool) {
	var header [27]byte
	if !p.read(offset, header[:]) || string(header[:5]) != "OggS\x00" {
		return oggPage{}, 0, false
	}
	laces := p.block(offset+27, int64(header[26]))
	if laces == nil {
		return oggPage{}, 0, false
	}
	length := int64(0)
	for _, lace := range laces {
		length += int64(lace)
	}
	bodyStart := offset + 27 + int64(len(laces))
	body := p.block(bodyStart, length)
	if body == nil {
		return oggPage{}, 0, false
	}
	return oggPage{header[5], binary.LittleEndian.Uint32(header[14:]), laces, body}, bodyStart + length, true
}

func (p *parser) ogg() error {
	var serial uint32
	var preSkip uint64
	var packet []byte
	identified := false
	for offset := int64(0); p.step(); {
		if offset >= maxBlockBytes {
			return ErrTooLarge
		}
		page, next, ok := p.oggPage(offset)
		if !ok {
			return ErrInvalid
		}
		if offset == 0 {
			if page.flags&2 == 0 {
				return ErrInvalid
			}
			serial = page.serial
		}
		offset = next
		if page.serial != serial {
			continue
		}
		if (page.flags&1 != 0) != (len(packet) != 0) {
			return ErrInvalid
		}
		for _, lace := range page.laces {
			n := len(packet) + int(lace)
			if n > maxBlockBytes {
				return ErrTooLarge
			}
			if n > cap(packet) {
				larger := make([]byte, len(packet), min(max(n, 2*cap(packet)), maxBlockBytes))
				copy(larger, packet)
				packet = larger
			}
			packet = append(packet, page.body[:lace]...)
			page.body = page.body[lace:]
			if lace == 255 {
				continue
			}
			if identified {
				return p.oggComments(packet, serial, preSkip)
			}
			var err error
			preSkip, err = p.oggIdentification(packet)
			if err != nil {
				return err
			}
			identified = true
			packet = packet[:0]
		}
	}
	return p.err
}

func (p *parser) oggIdentification(packet []byte) (uint64, error) {
	m := &p.metadata
	switch {
	case bytes.HasPrefix(packet, []byte("\x01vorbis")):
		if len(packet) < 30 || binary.LittleEndian.Uint32(packet[7:]) != 0 {
			return 0, ErrInvalid
		}
		m.Codec, m.Channels = "Vorbis", int(packet[11])
		m.SampleRate = int(binary.LittleEndian.Uint32(packet[12:]))
		if nominal := int32(binary.LittleEndian.Uint32(packet[20:])); nominal > 0 {
			m.Bitrate = int((int64(nominal) + 500) / 1000)
		}
	case bytes.HasPrefix(packet, []byte("OpusHead")):
		if len(packet) < 19 || packet[8] == 0 || packet[8] > 15 {
			return 0, ErrInvalid
		}
		m.Codec, m.Channels, m.SampleRate = "Opus", int(packet[9]), 48000
		if m.Channels != 0 {
			return uint64(binary.LittleEndian.Uint16(packet[10:])), nil
		}
	default:
		return 0, ErrUnsupported
	}
	if m.SampleRate == 0 || m.Channels == 0 {
		return 0, ErrInvalid
	}
	return 0, nil
}

func (p *parser) oggComments(packet []byte, serial uint32, preSkip uint64) error {
	prefix := []byte("\x03vorbis")
	if p.metadata.Codec == "Opus" {
		prefix = []byte("OpusTags")
	}
	if !bytes.HasPrefix(packet, prefix) {
		return ErrInvalid
	}
	p.comments(packet[len(prefix):])
	if granule := p.lastOggGranule(serial); granule > preSkip {
		p.metadata.DurationSeconds = float64(granule-preSkip) / float64(p.metadata.SampleRate)
	}
	return nil
}

// Capture patterns can also occur inside a packet. Verify the page checksum
// and cap candidate work even when hostile data repeats a plausible header.
func (p *parser) lastOggGranule(serial uint32) uint64 {
	n := min(p.size, oggTailBytes)
	tail := p.block(p.size-n, n)
	checksumBudget := 4 * oggTailBytes
	for end := len(tail); end > 0 && p.active(); {
		pos := bytes.LastIndex(tail[:end], []byte("OggS"))
		if pos < 0 {
			break
		}
		end = pos
		page := tail[pos:]
		if len(page) < 27 || page[4] != 0 || binary.LittleEndian.Uint32(page[14:]) != serial {
			continue
		}
		granule := binary.LittleEndian.Uint64(page[6:])
		headerLength := 27 + int(page[26])
		if granule>>63 != 0 || headerLength > len(page) {
			continue
		}
		length := headerLength
		for _, lace := range page[27:headerLength] {
			length += int(lace)
		}
		if length > len(page) {
			continue
		}
		checksumBudget -= length
		if checksumBudget < 0 {
			break
		}
		if oggChecksum(page[:length]) == binary.LittleEndian.Uint32(page[22:26]) {
			return granule
		}
	}
	return 0
}

var oggCRCTable = func() (table [256]uint32) {
	for i := range table {
		crc := uint32(i) << 24
		for range 8 {
			if crc&0x80000000 != 0 {
				crc = crc<<1 ^ 0x04c11db7
			} else {
				crc <<= 1
			}
		}
		table[i] = crc
	}
	return table
}()

func oggChecksum(page []byte) uint32 {
	var checksum uint32
	for i, b := range page {
		if i >= 22 && i < 26 {
			b = 0
		}
		checksum = checksum<<8 ^ oggCRCTable[byte(checksum>>24)^b]
	}
	return checksum
}
