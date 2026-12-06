package preview

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Tools names the FFmpeg binaries to use. Either may be empty, which turns
// off what needs it: ffprobe reads video details, ffmpeg takes frames and
// encodes WebP.
type Tools struct {
	FFmpeg  string
	FFprobe string
}

// tools is what the installed FFmpeg can do, found once at startup.
type tools struct {
	ffmpeg, ffprobe string
	webp            bool // the libwebp encoder is built in
	tonemap         bool // zscale and tonemap filters, for HDR video
	logger          *slog.Logger
}

const (
	detectTimeout = 10 * time.Second
	// FFmpeg runs below the server's own priority so that taking frames never
	// slows listings or file transfers.
	toolNiceness = 10
	// stderr is kept only for the log line of a failed run.
	maxToolStderr = 2 << 10
)

func detectTools(ctx context.Context, paths Tools, logger *slog.Logger) *tools {
	t := &tools{ffmpeg: paths.FFmpeg, ffprobe: paths.FFprobe, logger: logger}
	if t.ffmpeg == "" {
		return t
	}
	ctx, cancel := context.WithTimeout(ctx, detectTimeout)
	defer cancel()
	encoders, err := t.run(ctx, command{binary: t.ffmpeg, args: []string{"-hide_banner", "-encoders"}, limit: 1 << 20})
	if err != nil {
		logger.Warn("ffmpeg does not run; video thumbnails are off", "error", err)
		t.ffmpeg = ""
		return t
	}
	t.webp = hasListed(encoders, "libwebp")
	if filters, err := t.run(ctx, command{binary: t.ffmpeg, args: []string{"-hide_banner", "-filters"}, limit: 1 << 20}); err == nil {
		t.tonemap = hasListed(filters, "zscale") && hasListed(filters, "tonemap")
	}
	return t
}

// hasListed reports whether name appears as the second column of FFmpeg's
// -encoders or -filters listing, which follows a column of capability flags.
func hasListed(listing []byte, name string) bool {
	for line := range strings.Lines(string(listing)) {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[1] == name {
			return true
		}
	}
	return false
}

type command struct {
	binary string
	args   []string
	// inputs are passed as file descriptors 3, 4 and so on, so FFmpeg reads
	// files the storage layer already opened through its root and never gets
	// a path.
	inputs []*os.File
	stdin  io.Reader
	// limit caps stdout; a run that writes more fails.
	limit int
	// niceness is the child's CPU priority; 0 means toolNiceness.
	niceness int
}

var (
	errOutputTooLarge = errors.New("tool output exceeds the limit")
	// errToolBusy means the system refused FFmpeg a thread or memory, as in a
	// container with a low process limit. It says nothing about the file.
	errToolBusy = errors.New("ffmpeg could not get system resources")
)

// run starts the tool with an empty environment and returns its stdout. The
// context's deadline or cancellation kills it.
func (t *tools) run(ctx context.Context, c command) ([]byte, error) {
	cmd := exec.CommandContext(ctx, c.binary, c.args...)
	cmd.Env = []string{}
	cmd.Stdin = c.stdin
	for _, input := range c.inputs {
		// The child shares the descriptor's position, which an earlier run on
		// the same open file may have left anywhere.
		if _, err := input.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
		adviseRandom(input)
	}
	cmd.ExtraFiles = c.inputs
	stdout := &cappedBuffer{limit: c.limit}
	stderr := &cappedBuffer{limit: maxToolStderr, truncate: true}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	nice := c.niceness
	if nice == 0 {
		nice = toolNiceness
	}
	lowerPriority(cmd.Process.Pid, nice)
	err := cmd.Wait()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if stdout.exceeded {
		return nil, errOutputTooLarge
	}
	if err != nil {
		message := strings.TrimSpace(stderr.String())
		if strings.Contains(message, "Resource temporarily unavailable") || strings.Contains(message, "Cannot allocate memory") {
			return nil, fmt.Errorf("%w: %s", errToolBusy, message)
		}
		return nil, fmt.Errorf("%w: %s", err, message)
	}
	return stdout.Bytes(), nil
}

type cappedBuffer struct {
	bytes.Buffer
	limit    int
	truncate bool // keep the start quietly instead of failing the write
	exceeded bool
}

func (b *cappedBuffer) Write(data []byte) (int, error) {
	room := b.limit - b.Len()
	if len(data) <= room {
		return b.Buffer.Write(data)
	}
	b.Buffer.Write(data[:max(room, 0)])
	if b.truncate {
		return len(data), nil
	}
	b.exceeded = true
	return 0, errOutputTooLarge
}
