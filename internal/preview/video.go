package preview

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"math"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"filecanvas/internal/files"
)

// ErrInvalidVideo means FFmpeg could not read the file as a video.
var ErrInvalidVideo = errors.New("video could not be read")

// ErrNoSuchPart means a seek preview part past the end of the video.
var ErrNoSuchPart = errors.New("no such seek preview part")

// StoryboardFrames is how many frames a video's tile steps through while
// the pointer rests on it: a few, enough to show what the video is.
const StoryboardFrames = 6

// The storyboard spans this part of a video, past openings and intros and
// short of end credits.
const (
	storyboardStart = 0.15
	storyboardEnd   = 0.85
)

// storyboardTime is where frame index of a storyboard comes from.
func storyboardTime(index int, duration float64) float64 {
	step := (storyboardEnd - storyboardStart) / (StoryboardFrames - 1)
	return duration * (storyboardStart + float64(index)*step)
}

// A player shows the frame under the pointer while it hovers the seek bar.
// Those frames come in parts of SeekPartFrames, each one picture a row wide,
// so the first preview needs one FFmpeg run, not one for the whole video.
const SeekPartFrames = 10

// SeekFrames is how many seek preview frames a video has: one per ten
// seconds, at least 10 and at most 100, in whole parts.
func SeekFrames(duration float64) int {
	return min(100, max(10, int(math.Ceil(duration/100))*SeekPartFrames))
}

// seekTime is the middle of the stretch of video that seek frame index
// stands for.
func seekTime(index int, duration float64) float64 {
	return (float64(index) + 0.5) * duration / float64(SeekFrames(duration))
}

var videoExtensions = map[string]bool{
	".mp4": true, ".m4v": true, ".mov": true, ".mkv": true, ".webm": true,
	".avi": true, ".wmv": true, ".mpg": true, ".mpeg": true,
}

const (
	probeTimeout = 20 * time.Second
	frameTimeout = 45 * time.Second
	// A storyboard or seek preview makes several seeks into what may be a
	// slow share.
	storyboardTimeout = 90 * time.Second
	encodeTimeout     = 15 * time.Second
	maxProbeOutput    = 1 << 20
	maxPictureBytes   = 4 << 20
	// Past this length a frame comes from the keyframe at or before its time
	// rather than from decoding up to the exact time, which can mean hundreds
	// of 4K frames. Nobody can tell a storyboard of a film is seconds off.
	keyframeSeekAfter = 120.0
)

type VideoInfo struct {
	// Duration is in seconds; 0 when the container doesn't record it.
	Duration   float64 `json:"duration"`
	Width      int     `json:"width"` // as displayed, after rotation
	Height     int     `json:"height"`
	VideoCodec string  `json:"videoCodec"`
	AudioCodec string  `json:"audioCodec,omitempty"`
	HDR        bool    `json:"hdr"`
}

// Video returns a video's length, size and codecs.
func (s *Service) Video(ctx context.Context, sourceID, filePath string) (VideoInfo, error) {
	if !videoExtensions[strings.ToLower(path.Ext(filePath))] || s.tools.ffprobe == "" {
		return VideoInfo{}, ErrUnsupportedType
	}
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return VideoInfo{}, err
	}
	defer file.Content.Close()
	return s.probe(ctx, sourceID, filePath, file)
}

// Storyboard returns StoryboardFrames frames spread through a video, each no
// larger than size×size, in one picture: a grid StoryboardColumns wide, read
// left to right and top to bottom. One picture means one FFmpeg
// run, which reads the file's header once and makes all its seeks at once,
// and one request for the browser.
func (s *Service) Storyboard(ctx context.Context, sourceID, filePath string, size int) (Thumbnail, error) {
	if !videoExtensions[strings.ToLower(path.Ext(filePath))] {
		return Thumbnail{}, ErrUnsupportedType
	}
	return s.videoPicture(ctx, sourceID, filePath, size, storyboard, 0)
}

// SeekPreview returns part of a video's seek preview: SeekPartFrames frames,
// each no larger than size×size, in one row. Part p holds frames
// p×SeekPartFrames onwards, out of SeekFrames(duration).
func (s *Service) SeekPreview(ctx context.Context, sourceID, filePath string, size, part int) (Thumbnail, error) {
	if !videoExtensions[strings.ToLower(path.Ext(filePath))] {
		return Thumbnail{}, ErrUnsupportedType
	}
	if part < 0 || part*SeekPartFrames >= 100 {
		return Thumbnail{}, ErrNoSuchPart
	}
	return s.videoPicture(ctx, sourceID, filePath, size, seekPreview, part)
}

// The pictures made of a video.
const (
	poster = iota
	storyboard
	seekPreview
)

// StoryboardColumns is the width of a storyboard's grid, in frames.
const StoryboardColumns = 3

func (s *Service) videoPicture(ctx context.Context, sourceID, filePath string, size, kind, part int) (Thumbnail, error) {
	if size != 256 && size != 512 {
		return Thumbnail{}, fmt.Errorf("unsupported thumbnail size %d", size)
	}
	if s.tools.ffmpeg == "" || s.tools.ffprobe == "" {
		return Thumbnail{}, ErrUnsupportedType
	}
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return Thumbnail{}, err
	}
	defer file.Content.Close()
	name, slots := "poster", s.posterSlots
	switch kind {
	case storyboard:
		name, slots = fmt.Sprintf("storyboard-%dx%d", StoryboardColumns, StoryboardFrames/StoryboardColumns), s.storyboardSlots
	case seekPreview:
		name, slots = fmt.Sprintf("seek-%d", part), s.storyboardSlots
	}
	key := cacheKey(sourceID, filePath, size, file, variant+"-video-"+name+"-"+s.format.name)
	if err, failed := s.failures.get(key); failed {
		return Thumbnail{}, err
	}
	picture, err := s.cachedImage(ctx, key, sourceID, filePath, file.ModTime, slots, func() ([]byte, error) {
		info, err := s.probe(ctx, sourceID, filePath, file)
		if err != nil {
			return nil, err
		}
		if kind == poster {
			return s.grabPoster(ctx, file, info, size)
		}
		if info.Duration <= 0 {
			return nil, ErrUnsupportedType // spreading frames needs the length
		}
		var times []float64
		columns := StoryboardColumns
		if kind == storyboard {
			for index := range StoryboardFrames {
				times = append(times, storyboardTime(index, info.Duration))
			}
		} else {
			first := part * SeekPartFrames
			if first >= SeekFrames(info.Duration) {
				return nil, ErrNoSuchPart
			}
			for index := first; index < first+SeekPartFrames; index++ {
				times = append(times, seekTime(index, info.Duration))
			}
			columns = SeekPartFrames
		}
		return s.grabFrames(ctx, sourceID, filePath, file, info, size, times, columns)
	})
	// A file FFmpeg can't read fails the same way next time, and trying can
	// mean decoding 4K; until the file changes, the answer is remembered.
	if errors.Is(err, ErrInvalidVideo) || errors.Is(err, ErrUnsupportedType) {
		s.failures.put(key, err)
	}
	return picture, err
}

// posterTime is where a video's thumbnail comes from: past black openings
// and logos, short of spoilers.
func posterTime(duration float64) float64 {
	if duration > 20 {
		return duration * 0.1
	}
	return duration / 3
}

// seekArgs are the input options that place one input at a time. The
// decoder skips its deblocking pass, which costs a fifth of decoding and
// can't be seen once the frame is shrunk to a thumbnail.
func seekArgs(info VideoInfo, at float64, descriptor int) []string {
	args := []string{"-skip_loop_filter", "all"}
	if info.Duration > keyframeSeekAfter {
		args = append(args, "-noaccurate_seek", "-skip_frame", "nokey")
	}
	return append(args, "-ss", strconv.FormatFloat(at, 'f', 3, 64), "-fd", strconv.Itoa(descriptor), "-i", "fd:")
}

func (s *Service) grabPoster(ctx context.Context, file files.File, info VideoInfo, size int) ([]byte, error) {
	input, ok := file.Content.(*os.File)
	if !ok {
		return nil, ErrUnsupportedType
	}
	ctx, cancel := context.WithTimeout(ctx, frameTimeout)
	defer cancel()
	// fd alone: a playlist or concat file can't make FFmpeg open anything else.
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "fd", "-threads", "2"}
	args = append(args, seekArgs(info, posterTime(info.Duration), 3)...)
	// V, not v: the first video stream that isn't embedded cover art.
	args = append(args, "-map", "0:V:0", "-frames:v", "1", "-an", "-sn", "-dn",
		"-vf", frameFilter(size, info.HDR && s.tools.tonemap))
	args = append(args, s.encoderArgs()...)
	return s.runFFmpeg(ctx, append(args, "pipe:1"), []*os.File{input})
}

// grabFrames takes the frames at times in one run, as a grid columns wide.
// Each frame gets its own input, opened separately so they can seek
// independently; FFmpeg works through them at once, and the system reads
// the header they share only once.
func (s *Service) grabFrames(ctx context.Context, sourceID, filePath string, file files.File, info VideoInfo, size int, times []float64, columns int) ([]byte, error) {
	first, ok := file.Content.(*os.File)
	if !ok {
		return nil, ErrUnsupportedType
	}
	inputs := []*os.File{first}
	defer func() {
		for _, input := range inputs[1:] {
			input.Close()
		}
	}()
	for len(inputs) < len(times) {
		another, err := s.files.OpenFile(ctx, sourceID, filePath)
		if err != nil {
			return nil, err
		}
		input, ok := another.Content.(*os.File)
		if !ok {
			another.Content.Close()
			return nil, ErrUnsupportedType
		}
		inputs = append(inputs, input)
	}
	ctx, cancel := context.WithTimeout(ctx, storyboardTimeout)
	defer cancel()
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "fd", "-filter_threads", "1"}
	var graph strings.Builder
	for index, at := range times {
		args = append(args, "-threads", "1")
		args = append(args, seekArgs(info, at, 3+index)...)
		// Each input contributes its first frame, all stamped alike so the
		// grid takes them together.
		fmt.Fprintf(&graph, "[%d:V:0]trim=end_frame=1,setpts=0,%s[f%d];", index, frameFilter(size, info.HDR && s.tools.tonemap), index)
	}
	for index := range times {
		fmt.Fprintf(&graph, "[f%d]", index)
	}
	fmt.Fprintf(&graph, "xstack=inputs=%d:grid=%dx%d[grid]", len(times), columns, len(times)/columns)
	args = append(args, "-filter_complex", graph.String(), "-map", "[grid]", "-frames:v", "1")
	args = append(args, s.encoderArgs()...)
	return s.runFFmpeg(ctx, append(args, "pipe:1"), inputs)
}

func (s *Service) runFFmpeg(ctx context.Context, args []string, inputs []*os.File) ([]byte, error) {
	data, err := s.tools.run(ctx, command{binary: s.tools.ffmpeg, args: args, inputs: inputs, limit: maxPictureBytes, niceness: niceness(ctx)})
	switch {
	case ctx.Err() != nil:
		return nil, ctx.Err()
	case errors.Is(err, errToolBusy):
		s.logger.Warn("ffmpeg could not get system resources; raise the container's process limit", "error", err)
		return nil, err
	case err != nil:
		s.logger.Debug("video frame failed", "error", err)
		return nil, ErrInvalidVideo
	case len(data) == 0:
		return nil, ErrInvalidVideo
	}
	return data, nil
}

// frameFilter squares up anamorphic pixels, then fits the frame within
// size×size without enlarging it, in even dimensions because 4:2:0 chroma
// and zscale need them. HDR is mapped to SDR after scaling, which is
// cheaper and makes no visible difference at thumbnail size.
func frameFilter(size int, tonemap bool) string {
	// One scaling thread each: a storyboard runs several of these at once.
	filter := fmt.Sprintf("scale=w='trunc(iw*if(sar,sar,1)/2)*2':h=ih:threads=1,setsar=1,"+
		"scale=w='min(%[1]d,iw)':h='min(%[1]d,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:threads=1", size)
	if tonemap {
		filter += ",zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709," +
			"tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
	}
	return filter
}

func (s *Service) encoderArgs() []string {
	if s.format == webpFormat {
		return []string{"-c:v", "libwebp", "-quality", strconv.Itoa(webpQuality), "-f", "webp"}
	}
	return []string{"-c:v", "mjpeg", "-q:v", "3", "-f", "mjpeg"}
}

// encodeWebP hands raw pixels to FFmpeg on stdin.
func (t *tools) encodeWebP(ctx context.Context, img *image.RGBA, niceness int) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, encodeTimeout)
	defer cancel()
	width, height := img.Rect.Dx(), img.Rect.Dy()
	pixels := img.Pix
	if img.Stride != width*4 {
		pixels = make([]byte, 0, width*height*4)
		for y := range height {
			pixels = append(pixels, img.Pix[y*img.Stride:y*img.Stride+width*4]...)
		}
	}
	return t.run(ctx, command{binary: t.ffmpeg, limit: maxPictureBytes, niceness: niceness,
		stdin: bytes.NewReader(pixels),
		args: []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "pipe",
			"-f", "rawvideo", "-pix_fmt", "rgba", "-video_size", fmt.Sprintf("%dx%d", width, height), "-i", "pipe:0",
			"-frames:v", "1", "-c:v", "libwebp", "-quality", strconv.Itoa(webpQuality), "-f", "webp", "pipe:1"}})
}

func (s *Service) probe(ctx context.Context, sourceID, filePath string, file files.File) (VideoInfo, error) {
	return cachedDetails(ctx, s, "video", sourceID, filePath, file, func() (VideoInfo, error) {
		input, ok := file.Content.(*os.File)
		if !ok {
			return VideoInfo{}, ErrUnsupportedType
		}
		if err := acquire(ctx, s.probeSlots); err != nil {
			return VideoInfo{}, err
		}
		defer release(s.probeSlots)
		ctx, cancel := context.WithTimeout(ctx, probeTimeout)
		defer cancel()
		output, err := s.tools.run(ctx, command{binary: s.tools.ffprobe, inputs: []*os.File{input}, limit: maxProbeOutput, niceness: niceness(ctx), args: []string{
			"-v", "error", "-protocol_whitelist", "fd", "-fd", "3", "-i", "fd:", "-of", "json",
			"-show_entries", "format=duration:stream=codec_type,codec_name,width,height,color_transfer" +
				":stream_disposition=attached_pic:stream_side_data=rotation"}})
		if err != nil {
			if ctx.Err() != nil {
				// A slow share isn't the file's fault; try again next time.
				return VideoInfo{}, ctx.Err()
			}
			if errors.Is(err, errToolBusy) {
				return VideoInfo{}, err
			}
			s.logger.Debug("video probe failed", "error", err)
			return VideoInfo{}, ErrInvalidVideo
		}
		return parseProbe(output)
	})
}

func parseProbe(output []byte) (VideoInfo, error) {
	var probe struct {
		Streams []struct {
			CodecType     string `json:"codec_type"`
			CodecName     string `json:"codec_name"`
			Width         int    `json:"width"`
			Height        int    `json:"height"`
			ColorTransfer string `json:"color_transfer"`
			Disposition   struct {
				AttachedPic int `json:"attached_pic"`
			} `json:"disposition"`
			SideData []struct {
				Rotation float64 `json:"rotation"`
			} `json:"side_data_list"`
		} `json:"streams"`
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if err := json.Unmarshal(output, &probe); err != nil {
		return VideoInfo{}, ErrInvalidVideo
	}
	var info VideoInfo
	for _, stream := range probe.Streams {
		switch {
		case stream.CodecType == "video" && stream.Disposition.AttachedPic == 0 && info.VideoCodec == "":
			info.VideoCodec, info.Width, info.Height = stream.CodecName, stream.Width, stream.Height
			info.HDR = stream.ColorTransfer == "smpte2084" || stream.ColorTransfer == "arib-std-b67"
			for _, side := range stream.SideData {
				if quarterTurns := int(math.Round(side.Rotation/90)) % 2; quarterTurns != 0 {
					info.Width, info.Height = info.Height, info.Width
				}
			}
		case stream.CodecType == "audio" && info.AudioCodec == "":
			info.AudioCodec = stream.CodecName
		}
	}
	if info.VideoCodec == "" {
		return VideoInfo{}, ErrInvalidVideo
	}
	if duration, err := strconv.ParseFloat(probe.Format.Duration, 64); err == nil && duration > 0 && !math.IsInf(duration, 0) {
		info.Duration = duration
	}
	return info, nil
}

// failureMemo remembers pictures that couldn't be made, so a file FFmpeg
// can't read isn't decoded again on every request. Keys include the file's
// size and time, so a changed file is tried again.
type failureMemo struct {
	mu      sync.Mutex
	entries map[string]error
}

const maxMemoFailures = 4096

func newFailureMemo() *failureMemo { return &failureMemo{entries: map[string]error{}} }

func (m *failureMemo) get(key string) (error, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	err, ok := m.entries[key]
	return err, ok
}

func (m *failureMemo) put(key string, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.entries) >= maxMemoFailures {
		clear(m.entries)
	}
	m.entries[key] = err
}
