FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS web-build
WORKDIR /src
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY web/ ./
RUN bun run check && bun run test && bun run build

FROM golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN GOTOOLCHAIN=local go mod download && go mod verify
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off go build -trimpath -ldflags="-s -w" -o /filecanvas ./cmd/filecanvas
# A named volume mounted here inherits this ownership on first use.
RUN mkdir -p /state/var/lib/filecanvas && chmod 0700 /state/var/lib/filecanvas

# FFmpeg enables video previews and WebP thumbnails. Without it, image
# thumbnails fall back to JPEG and video previews are unavailable.
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache --no-scripts ffmpeg=9.1-r0
COPY --from=build /filecanvas /filecanvas
COPY --from=web-build /src/dist /web
COPY --from=build --chown=10001:10001 /state/var/lib/filecanvas /var/lib/filecanvas
USER 10001:10001
ENV FILECANVAS_CONFIG=/config/filecanvas.yaml FILECANVAS_WEB_DIR=/web
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD ["/filecanvas", "healthcheck"]
ENTRYPOINT ["/filecanvas"]
