package main

import (
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"filecanvas/internal/auth"
	"filecanvas/internal/config"
	"filecanvas/internal/state"
	"filecanvas/internal/store"
)

func keyCommand(action string, args []string) error {
	flags := flag.NewFlagSet("users "+action, flag.ContinueOnError)
	configPath := flags.String("config", os.Getenv("FILECANVAS_CONFIG"), "YAML configuration file")
	root := flags.String("root", os.Getenv("FILECANVAS_ROOT"), "read-only fixture source")
	newPath := flags.String("new-key-file", "", "new private key file; keep the old key for retained backups")
	confirmed := flags.Bool("confirm-key-loss", false, "discard lost factors and require their replacement")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected account command arguments")
	}
	cfg, err := loadConfig(*configPath, *root)
	if err != nil {
		return err
	}
	unlock, err := state.Lock(cfg.DataDir)
	if err != nil {
		return err
	}
	defer unlock()
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(cfg.DataDir, "filecanvas.db"))
	if err != nil {
		return err
	}
	defer db.Close()
	if action == "invalidate-restored" {
		key, err := state.ReadKey(cfg.AuthKeyFile)
		if err != nil {
			return err
		}
		if err = auth.ValidateKey(ctx, db, key); err != nil {
			return err
		}
		if err = auth.InvalidateRestoredState(ctx, db); err != nil {
			return err
		}
		fmt.Fprintln(os.Stderr, "Restored sessions, challenges, activation and recovery codes invalidated. Pending accounts need new activation credentials.")
		return nil
	}
	if *newPath == "" {
		return errors.New("specify --new-key-file; the existing key is never overwritten")
	}
	if err := config.ValidateSecretPath(cfg, *newPath); err != nil {
		return err
	}
	if action == "recover-key" && !*confirmed {
		return errors.New("recover-key requires --confirm-key-loss; existing MFA factors will require replacement")
	}
	var previous []byte
	if action == "rotate-key" {
		previous, err = state.ReadKey(cfg.AuthKeyFile)
		if err != nil {
			return err
		}
		if err = auth.ValidateKey(ctx, db, previous); err != nil {
			return err
		}
	}
	next := make([]byte, 32)
	if _, err = rand.Read(next); err != nil {
		return err
	}
	if err = state.WritePrivate(*newPath, next); err != nil {
		return err
	}
	if action == "rotate-key" {
		err = auth.RotateKey(ctx, db, previous, next)
	} else {
		err = auth.ResetLostKey(ctx, db, next)
	}
	if err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, "Key operation completed. Set authKeyFile to the new private file before starting the server. Keep old keys while retained backups depend on them.")
	return nil
}
