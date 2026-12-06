# Security policy

Folderplane is an early alpha, with no supported production release. Use sample data to evaluate it. Read [security limits](docs/security.md) before granting write access or exposing the server on a network.

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/notborges/folderplane/security/advisories/new) to report security issues. Include steps to reproduce the problem and a small sample you can share. Keep exploits, credentials, private filenames, and source contents out of public issues.

## Security limits

See [docs/security.md](docs/security.md) for source permissions, file-content handling, FFmpeg isolation, and filesystem races. Native TLS requires hybrid key exchange; browser support for post-quantum certificates remains unverified.
