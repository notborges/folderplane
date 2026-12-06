//go:build !darwin && !linux

package store

import "errors"

func prepareDatabase(string) error { return errors.New("private app databases require Linux or macOS") }
