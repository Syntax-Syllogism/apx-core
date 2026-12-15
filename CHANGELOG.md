# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0/).

## [Unreleased]

## [0.4.1] - 2026-12-15

### Changed

- Internal maintenance and tooling updates

## [0.4.0] - 2026-11-30

### Fixed

- Resolved 14 outstanding tech-debt findings in the shared apx engine

## [0.3.3] - 2026-11-29

### Changed

- Updated `@salesforce/core` from 9.3.0 to 9.6.0 and its JSforce dependency from 3.10.27 to 3.13.3.
- Updated runtime dependencies `faye` (1.5.1), `faye-websocket` (0.12.0), `memfs` (4.80.0), `tough-cookie` (6.1.0), `undici` (8.13.1), `websocket-driver` (0.8.0), and `websocket-extensions` (0.2.0).
- Updated `tldts` and `tldts-core` to 7.5.5 and `@jsonjoy.com/buffers` to 17.67.0. The `memfs` update adds the `@jsonjoy.com/fs-*` packages.

## [0.3.2] - 2026-11-17

### Changed

- Upgraded `@salesforce/core` from major 8 to major 9. Consumers that supply a Salesforce `Connection` must upgrade to `@salesforce/core` 9.

### Security

- Resolved high-severity Dependabot alerts in the `minimatch` dependency used by `typescript-estree`

## [0.3.1] - 2026-10-01

### Fixed

- Restored CLI parity for `apx dead` command with `--dead-only` flag and `ux.table` report layout

## [0.3.0] - 2026-10-01

### Added

- Command use cases with previews and pure renderers

## [0.2.0] - 2026-09-30

### Added

- AEP code generation and dead-code analysis capabilities

## [0.1.0] - 2026-09-30

### Changed

- Internal maintenance and tooling updates
