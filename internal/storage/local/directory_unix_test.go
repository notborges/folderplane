//go:build darwin || linux

package local_test

import (
	"context"
	"errors"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"filecanvas/internal/files"
)

func TestNamedPipeIsRejectedWithoutWaitingForAWriter(t *testing.T) {
	root := t.TempDir()
	fifo := filepath.Join(root, "pipe")
	if err := syscall.Mkfifo(fifo, 0600); err != nil {
		t.Fatal(err)
	}
	browser := openBrowser(t, root)
	result := make(chan error, 1)
	go func() { _, err := browser.ReadDirectory(context.Background(), "pipe", "", 10); result <- err }()
	select {
	case err := <-result:
		if !errors.Is(err, files.ErrNotDirectory) {
			t.Fatalf("got %v", err)
		}
	case <-time.After(time.Second):
		// Unblock a regressed reader before test cleanup closes its root handle.
		if fd, err := syscall.Open(fifo, syscall.O_RDWR|syscall.O_NONBLOCK, 0); err == nil {
			defer syscall.Close(fd)
		}
		t.Fatal("opening a named pipe blocked directory browsing")
	}
}

func TestNamedPipeIsNotOpenedAsAFile(t *testing.T) {
	root := t.TempDir()
	if err := syscall.Mkfifo(filepath.Join(root, "pipe"), 0600); err != nil {
		t.Fatal(err)
	}
	browser := openBrowser(t, root)
	result := make(chan error, 1)
	go func() {
		file, err := browser.OpenFile(context.Background(), "pipe")
		if err == nil {
			file.Content.Close()
		}
		result <- err
	}()
	select {
	case err := <-result:
		if !errors.Is(err, files.ErrNotFile) {
			t.Fatalf("got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("opening a named pipe blocked")
	}
}
