package main

import (
	"context"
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

func accountCommand(args []string) error {
	if len(args) > 0 && (args[0] == "rotate-key" || args[0] == "recover-key" || args[0] == "invalidate-restored") {
		return keyCommand(args[0], args[1:])
	}
	if len(args) == 0 || (args[0] != "bootstrap" && args[0] != "recover") {
		return errors.New("use users bootstrap, recover, rotate-key, recover-key, or invalidate-restored; see the development guide for required arguments")
	}
	flags := flag.NewFlagSet("users "+args[0], flag.ContinueOnError)
	configPath := flags.String("config", os.Getenv("FILECANVAS_CONFIG"), "YAML configuration file")
	root := flags.String("root", os.Getenv("FILECANVAS_ROOT"), "read-only fixture source")
	username := flags.String("username", "", "account username")
	output := flags.String("token-file", "", "new private file for the single-use activation credential")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if *username == "" || *output == "" || flags.NArg() != 0 {
		return errors.New("specify --username and a new --token-file; credentials are never written to logs or command arguments")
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
	if args[0] == "bootstrap" {
		var count int
		if err := db.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&count); err != nil {
			return err
		}
		if count != 0 {
			return auth.ErrConflict
		}
		if err := state.InitializeKey(cfg.AuthKeyFile); err != nil {
			return err
		}
	} else {
		key, err := state.ReadKey(cfg.AuthKeyFile)
		if err != nil {
			return err
		}
		if err = auth.ValidateKey(ctx, db, key); err != nil {
			return err
		}
	}
	if err := config.ValidateSecretPath(cfg, *output); err != nil {
		return err
	}
	// Reserve the destination before consuming a bootstrap/recovery action.
	file, err := os.OpenFile(*output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create activation output: %w", err)
	}
	defer file.Close()
	var token string
	if args[0] == "bootstrap" {
		token, err = auth.Bootstrap(ctx, db, *username)
	} else {
		token, err = auth.Recover(ctx, db, *username)
	}
	if err != nil {
		os.Remove(*output)
		return err
	}
	if _, err = file.WriteString(token + "\n"); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, "Activation credential written to the private output file. It expires in 30 minutes. Open Folderplane and choose Activate account.")
	return nil
}
