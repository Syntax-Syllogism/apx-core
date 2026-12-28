# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0/).

## [Unreleased]

## [0.7.0] - 2026-12-28

### Added

- Exported `getErrorCause`, `isOptionsValidationError` and the `APX_ERROR_CODES` list, so callers no longer need to read `error.data` or match error names
- Added `removalGroups` to dead-code results, grouping findings that are safe to delete only together, and exported the `RemovalGroup` and `DeadFetchOptions` types
- Added a `concurrency` option (default 4) to `fetchClassInventory`, `fetchDependencyGraph` and the `dead` use case

### Changed

- **Breaking:** `DeadCodeResult` now requires `removalGroups`
- **Breaking:** removed the `test-pairing-invariant` error code and added `invalid-concurrency`

### Fixed

- Destructive manifests no longer select a paired test when its subjects are excluded

## [0.6.0] - 2026-12-26

### Added

- Exported `ENTRY_METHOD_ANNOTATIONS`, `ENTRY_INTERFACES`, and `BINDING_SOURCES` from the public entry point so callers can reuse the dead-code classifier's default rule lists instead of copying them
- Added optional `CommandDescriptor.manualStepsInResult` (set to `true` on `generateUnitOfWork`) and optional `manualStepsInResult` on `renderGenerationResult`
- Added optional `truncated` flag to dead-code results, set when analysis stops at the round limit with classes still pending
- Added optional `entryInterfaces` include/exclude overrides to dead-code classification, so callers can add or remove entry-point interfaces
- Excluded destructive-manifest entries now include a `reason` (`di-risk` or `referrer`) explaining why the class was left out

### Fixed

- Destructive manifests now exclude DI-risk classes by default, so they are no longer listed for deletion
- Eight more Salesforce platform interfaces are recognized as entry points, so classes implementing them are no longer reported as dead: `Auth.SamlJitHandler`, `Auth.AuthProviderPlugin`, `Auth.ConfigurableSelfRegHandler`, `Site.UrlRewriter`, `Metadata.DeployCallback`, `Support.EmailTemplateSelector`, `QuickAction.QuickActionDefaultsHandler`, and `System.SandboxPostCopy`. Expect fewer dead-code findings for these classes
- The max-rounds dead-code warning now appears only when analysis was actually truncated, instead of whenever the round limit was reached

### Deprecated

- Using `commandId: 'generate-unitofwork'` for manual-steps-only rendering is deprecated

## [0.5.0] - 2026-12-24

### Added

- Added `excluded` entries (each dropped class name and its blocking referrers) to `RenderedDeadManifest` and displayed excluded classes in dead-code reports using the manifest snapshot member count when present; legacy manifest snapshots without `excluded` are treated as having no exclusions when rendering reports

### Changed

- Enforced single-interior-underscore validation for Apex type names and prefixes (rejecting consecutive and trailing underscores such as `Foo__Bar`, `Foo_`, and `ax_`) with `invalid-identifier` (breaking for previously accepted invalid inputs)
- Updated dead-code classification and destructive manifest selection: entry points inherited through `parentClass` chains are now detected, classes bound through `PlatformEvents_Subscription__mdt` are treated as live, test pairing is disabled when dependency data is incomplete, and classes still referenced outside the manifest are excluded from it and listed in the manifest's `excluded` entries

### Fixed

- Pinned the minimatch dependency override to 11.0.22
- Detected inherited entry points through `parentClass` chains
- Treated `PlatformEvents_Subscription__mdt` consumers as bound during dead-code analysis
- Disabled test pairing when dependency data is truncated
- Long object names no longer caused unrelated generation artifacts to fail validation

### Security

- Patched vulnerable transitive dependencies

## [0.4.1] - 2026-12-15

### Changed

- Internal maintenance and tooling updates

## [0.4.0] - 2026-11-30

### Added

- Exported `renderDeadCodeReportBlocks` for structured dead-code report rendering
- Added error codes `invalid-identifier`, `path-outside-output`, `invalid-xml-value`, and `incomplete-query`

### Changed

- Enforced stricter Salesforce identifier and 40-character length validation across naming helpers and command option schemas, rejecting invalid inputs with `invalid-identifier` (breaking for previously accepted invalid names)
- Rejected absolute artifact paths, output-directory traversal, and symlinks resolving outside the output directory with `path-outside-output`
- Escaped XML substitutions in generated metadata and rejected characters forbidden by XML 1.0 with `invalid-xml-value`
- Updated generated Apex and metadata output templates (pinned by golden fixtures under `test/fixtures/golden/`)
- Updated dead-code analysis classification and manifest rules: expanded entry-point detection, stricter test-pairing checks, closed `deadOnly` manifest membership, incomplete dependency target retention, and stale manifest file warnings

### Fixed

- Failed with `incomplete-query` when class inventory or binding metadata queries return incomplete results instead of reporting partial data as complete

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
