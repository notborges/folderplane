package preview

import (
	"bytes"
	"context"
	"encoding/binary"
	"hash/crc32"
	"io"
	"time"

	"filecanvas/internal/files"
)

// memoryOpener serves files from memory, for tests that only need bytes.
type memoryOpener map[string][]byte

func (o memoryOpener) OpenFile(_ context.Context, _, path string) (files.File, error) {
	data, ok := o[path]
	if !ok {
		return files.File{}, files.ErrNotFound
	}
	return files.File{Content: nopCloser{bytes.NewReader(data)}, Name: path, Size: int64(len(data)), ModTime: timeFor(0)}, nil
}

type nopCloser struct{ io.ReadSeeker }

func (nopCloser) Close() error { return nil }

func writeChunk(out *bytes.Buffer, kind string, data []byte) {
	out.Write(binary.BigEndian.AppendUint32(nil, uint32(len(data))))
	out.WriteString(kind)
	out.Write(data)
	crc := crc32.NewIEEE()
	crc.Write([]byte(kind))
	crc.Write(data)
	out.Write(binary.BigEndian.AppendUint32(nil, crc.Sum32()))
}

func timeFor(n uint16) time.Time { return time.Unix(1_700_000_000+int64(n), 0) }
