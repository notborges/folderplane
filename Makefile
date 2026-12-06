export GOTOOLCHAIN = local
export GOPROXY = off

.PHONY: dev test check build web-dev web-check web-test web-build verify

dev:
	go run ./cmd/filecanvas --root ./examples/library

test:
	go test -race ./...

check:
	go vet ./...
	@test -z "$$(gofmt -l cmd internal)" || (gofmt -l cmd internal; exit 1)

build:
	go build -trimpath -o bin/filecanvas ./cmd/filecanvas

web-dev:
	cd web && bun run dev

web-check:
	cd web && bun run check

web-test:
	cd web && bun run test

web-build:
	cd web && bun run build

verify: test check web-check web-test build web-build
