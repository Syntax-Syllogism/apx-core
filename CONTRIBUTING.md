# Contributing to apx-core

Thank you for your interest in contributing to apx-core! This is a hobbyist project, and we welcome all kinds of contributions.

## How to Contribute

1. **Report Bugs:** If you find a bug, please open an issue with a clear description and steps to reproduce.
1. **Suggest Features:** Have an idea? Open an issue to discuss it.
1. **Open an issue, not a pull request.** This repository does not accept pull requests. Describe the problem or proposed change in an issue, and include a minimal example or the steps to reproduce it.

## Development Setup

See the [README](README.md) for instructions on how to set up the project locally.

## Dependency Overrides

`package.json` pins dev-only transitive dependencies under `overrides` to patch Dependabot alerts that upstream packages have not yet adopted. Dependabot does not bump `overrides`, so review them periodically and after dev-dependency updates.

Exact versions are kept instead of `^` ranges because caret overrides let `npm` re-resolve to a newer patch during `npm ci`, causing `EUSAGE` lockfile mismatch failures when a new patch is published (see PR #44 / commit `817f4d1`).

| Override                     | Version   | Upstream path and declared range                                                                                               | Advisory / provenance                                                                                                                                                                         | Removal condition                                                                                                         |
| ---------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `mocha` → `minimatch`        | `11.0.22` | `mocha@12.0.3` requests `minimatch@^10.2.2`                                                                                    | High Dependabot alert(s) on `minimatch` (`10.x` / `< 11.0.22`). Introduced in `a277c18` (#39) as `^11.0.19`; pinned exactly in `817f4d1` (#44). Exact GHSA IDs are not stored in git history. | Remove when `mocha` declares `minimatch` `>= 11.0.22` (or a patched major) directly.                                      |
| `test-exclude` → `minimatch` | `11.0.22` | `c8@12.0.0` → `test-exclude@8.0.0` requests `minimatch@^10.2.2`                                                                | Same `minimatch` alert(s) as above; introduced in `a277c18` (#39) as `^11.0.19` and pinned exactly in `817f4d1` (#44). Exact GHSA IDs are not stored in git history.                          | Remove when `test-exclude` (via `c8`) declares `minimatch` `>= 11.0.22` (or a patched major) directly.                    |
| `mocha` → `glob`             | `14.0.6`  | `mocha@12.0.3` requests `glob@^13.0.0` (was `13.0.6`)                                                                          | Open Dependabot alert(s) patched in `3a81b9e` (#46). Exact GHSA IDs are not stored in git history.                                                                                            | Remove when `mocha` declares `glob` `>= 14.0.6` directly.                                                                 |
| `test-exclude` → `glob`      | `14.0.6`  | `c8@12.0.0` → `test-exclude@8.0.0` requests `glob@^13.0.6` (was `13.0.6`)                                                      | Same `glob` alert(s) patched in `3a81b9e` (#46).                                                                                                                                              | Remove when `test-exclude` (via `c8`) declares `glob` `>= 14.0.6` directly.                                               |
| `katex`                      | `0.18.10` | `markdownlint-cli2@0.24.2` → `markdownlint@0.42.2` → `micromark-extension-math@3.1.0` requests `katex@^0.16.0` (was `0.16.47`) | Open Dependabot alert(s) patched in `3a81b9e` (#46). Exact GHSA IDs are not stored in git history.                                                                                            | Remove when `micromark-extension-math` (via `markdownlint` / `markdownlint-cli2`) declares `katex` `>= 0.18.10` directly. |

### Periodic review

1. Run `npm ls minimatch glob katex --all` and inspect parent declared ranges in `package-lock.json`.
2. Remove an override only when every upstream parent declares a patched version (or is no longer in the dependency tree).
3. Run `npm ci --no-audit --no-fund`, `npm test`, and confirm no Dependabot alerts reopen.

## Code of Conduct

Please note that this project is released with a [Contributor Code of Conduct](CODE_OF_CONDUCT.md). By participating in this project you agree to abide by its terms.
