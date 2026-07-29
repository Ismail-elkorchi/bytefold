# CHANGELOG

## Unreleased

### Breaking changes

- Replace the separate archive/ZIP/compression profile types with one `SafetyProfile` union: `"compatible" | "strict" | "untrusted"`.
- Rename reader option `profile` to `safetyProfile`, replace `"compat"` with `"compatible"` and `"agent"` with `"untrusted"`, and remove `isStrict`.
- Select safety once when opening or constructing a reader. `audit()`, `assertSafe()`, entry-open, and extraction options no longer accept a second safety-profile or strictness override.
- Simplify public report types:
  - audit `ok` becomes `isSafe`;
  - normalization `ok` becomes `isSuccessful`;
  - summary fields use explicit names such as `entryCount`, `warningCount`, `errorCount`, and `outputEntryCount`;
  - compression capabilities use `canCompress`, `canDecompress`, and `limitations`.
- Remove the separately versioned JSON Schema contract: reports and error JSON no longer include `schemaVersion`, `BYTEFOLD_REPORT_SCHEMA_VERSION` and `BytefoldReportSchemaVersion` are removed, and schema files are no longer published.
- Remove the error JSON `hint` field because it duplicated `message`; error JSON remains available through `toJSON()` with `message` and `context`.
- Reports are plain JSON-safe objects without report-specific `toJSON()` methods.
- Remove `ArchiveEntry.raw`, untyped ZIP/TAR option bags, and test-only runtime exports for inspecting resource defaults.
- `CompressionMethod` is now `number` for registered codecs; `BuiltInCompressionMethod` names the built-in `0 | 8 | 9 | 93` set.
- `createCompressor()` and `createDecompressor()` now return their real `ReadableWritablePair<Uint8Array, Uint8Array>` shape instead of claiming the returned plain pair is a `TransformStream`.
- Replace the shared `CompressionOptions` type with direction-specific `CompressorOptions` and `DecompressorOptions`; decompressor `limits` is narrowed to the relevant `DecompressionLimits` fields.
- Replace XZ-specific buffer/output ceiling codes with the shared `COMPRESSION_RESOURCE_LIMIT` code. Invalid transform options now fail with `COMPRESSION_INVALID_OPTIONS`, while corrupt native-backend input fails with `COMPRESSION_BAD_DATA`.
- Keep root and runtime entrypoints as high-level façades. Import ZIP and TAR classes, errors, codec registration, and format-specific types from `/zip`, `/node/zip`, or `/tar`.
- Require `ArchiveReader.close()` on every unified reader. Single-file compressed readers no longer expose a `normalizeToWritable` method that can only throw; the optional method now represents a real normalization capability.
- Restrict `createArchiveWriter()` to actual archive/container formats in `ArchiveWriterFormat`, require an explicit entry source, and select façade-owned writer/per-entry option types from the literal output format. Unified writer options are flat; advanced encryption and progress controls remain on `/zip`. Use `createCompressor()` for raw gzip, Brotli, or Zstandard output; read-only bzip2 and XZ formats are likewise excluded from the writer type.
- Remove the static `@ismail-elkorchi/bytefold/support` entrypoint and its `runtimeSupport()`/`supportMatrix` exports. Use `getCompressionCapabilities()` for current-runtime compression capabilities and `SPEC.md` for the documented compatibility contract.

Migration: choose one `safetyProfile` when creating the reader, replace old report and capability field names with their new names, stop reading `schemaVersion`, consume `message` instead of error `hint`, use the typed `zip`/`tar` reader option fields, and replace `CompressionOptions` annotations with `CompressorOptions` or `DecompressorOptions`. Import format-specific APIs from their package subpaths, always close unified readers, check `normalizeToWritable` before calling it, flatten unified writer options (`{ zip: { defaultMethod } }` becomes `{ defaultMethod }`, and similarly for TAR), pass an explicit empty byte source for metadata-only writer entries, and replace `createArchiveWriter("gz" | "br" | "zst", ...)` with `createCompressor({ algorithm })`. Use `maxOutputBytes` or `limits.maxTotalDecompressedBytes` for direct decompression instead of the archive-level `maxTotalUncompressedBytes` field. Handle all decompression ceilings through `COMPRESSION_RESOURCE_LIMIT`. TypeScript consumers should use the exported report/error types as the structural contract; consumers that previously loaded the published schemas must validate their own application boundary if runtime validation is required. No compatibility aliases are provided during the 0.x alpha.

### Changed

- require explicit `url.allowHttp` opt-in for insecure `http:` archive URLs in Node, Bun, and Deno adapters; web remains HTTPS-only.
- remove repository manifests, generated context indexes, historical changelog guards, documentation score gates, exact declaration/fixture hashes, dead entrypoint wrappers, and duplicate policy/reference files.
- simplify `npm run check` to avoid repeated builds while retaining Node, Deno, Bun, JSR, web-bundle, and packed-package verification.
- consolidate CI, browser, security, and release workflows around maintained user-facing checks.
- simplify contributor instructions and issue templates so they ask for user evidence rather than repository-internal paperwork.
- remove Dependabot configuration and refresh development dependencies and GitHub Actions to their latest releases.
- enable stricter TypeScript checks for unused declarations, side-effect imports, isolated modules/declarations, and full dependency declaration checking.
- type JSON values, issue-code unions, and built-in compression methods explicitly.
- remove the duplicate JSON Schema files, custom test validator, schema packaging policy, and schema-only assertions; retain focused exact-shape and JSON-safety tests.
- clean library and test output directories before compilation so deleted sources cannot survive as stale package artifacts.
- remove unnecessary stream, serializer, error, and test-hook casts plus dead fields and XZ debug instrumentation.
- validate gzip fixed headers before backend decode; harden fragmented Deflate64 dynamic trees and reject trailing compressed payload bytes.
- reject non-canonical XZ VLIs, reserved LZMA2 dictionary bits, and invalid range-coder termination; treat SHA-256 checks as fully verified in archive compatibility notes.
- enforce XZ index record and byte ceilings inside the streaming decoder as well as archive preflight.
- harden bzip2 Huffman/run decoding, preflight expanded block output before allocation, and report bzip2 limits as resource failures.
- validate public compression tuning and limit values, preserve abort errors, normalize backend corruption errors, and compute ratios without floating-point overflow.
- decode concatenated Zstandard frames and skip skippable frames instead of silently stopping after the first native-backend frame.
- remove the Deno-specific Brotli/Zstandard blacklist; current Deno support is discovered and exercised through the same constructor capability probes as other Web Compression Streams runtimes.
- split archive and compression façades from their opening, writing, capability, and transform services; centralize seekable ZIP transport policy shared by Node, Deno, and Bun.
- replace private `__preflight` and `__zipReader` fields cast onto public archive options with an explicit internal opening context.

## 0.8.1

### Changed

- Rework README and module overview docs for faster first-use onboarding and clearer navigation.
- Add runnable offline examples and include `examples:run` in check workflows.
- Add example doc blocks (Goal/Prereqs/Run/Expected output/Safety notes) for every `examples/*.mjs` file.
- Expand API-adjacent docs and key JSDoc examples without changing runtime behavior.

## 0.8.0

### Changed

- narrow JSR public export surface to `@ismail-elkorchi/bytefold` and `@ismail-elkorchi/bytefold/support` to keep documented-symbol scoring stable.
- raise docs-policy score target to `18` and documented-symbol threshold to `0.9`.
- update `SPEC.md` JSR entrypoint inventory to match `jsr.json`.

### Fixed

- harden `FileSink` open flags in `src/node/zip/Sink.ts` with no-follow and restrictive mode.
- harden temporary file handling in encryption tests by using secure temporary directories.
- remove dynamic URL taint flow in `scripts/jsr-score-gate.mjs` by using fixed scope/package endpoint construction.

## 0.7.3

### Fixed

- increase TSDoc coverage on public runtime and format entrypoint exports to improve JSR documented-symbol scoring.

## 0.7.2

### Fixed

- restore package metadata fields (`repository`, `bugs`, `homepage`) required for npm trusted-publisher provenance validation.
- align package version metadata for npm + JSR release parity.

## 0.7.1

### Fixed

- release workflow compatibility with `actions/setup-node@v6` by removing unsupported `always-auth` input.

## 0.7.0

### Added

- Public support-matrix entrypoint `@ismail-elkorchi/bytefold/support` (`./support`) with typed `supportMatrix` and `runtimeSupport()` exports.
- Runtime freshness policy artifacts:
  - floor + pinned runtime policy in `tools/runtime-versions.json`
  - non-blocking latest-channel workflow `.github/workflows/runtime-latest.yml`
  - staleness oracle `scripts/runtime-staleness-check.mjs`.
- Documentation policy gate (`tools/docs-policy.json` + `scripts/docs-policy-check.mjs`) integrated into `npm run check`.
- `scripts/jsr-score-gate.mjs` for JSON API-based JSR score assertions.

### Changed

- CI now runs explicit Linux floor and Linux pinned-current required lanes sourced from runtime policy.
- Release workflow now reads runtime policy versions and publishes npm via trusted-publisher flow (OIDC, no npm token requirement).
- README now includes npm + JSR install paths and the support entrypoint reference.

## 0.6.0

### Added

- Chromium browser smoke suite for `@ismail-elkorchi/bytefold/web` (`test/browser/web-entrypoint.pw.ts`) proving Blob ZIP roundtrip, web writer roundtrip (ZIP store-only + TAR), and adversarial URL `maxInputBytes` cancellation behavior.
- Deterministic security simulation corpus (`test/security-audit-simulation.test.ts`) covering traversal adversaries (zip/tar) and web URL scheme abuse at the adapter boundary.
- Synthetic Zip64 boundary falsifier suite (`test/zip64-boundary.test.ts`) covering EOCD sentinel/locator/record combinations and >4GiB central-directory offset mutations.
- Zip64 writer structural proof suite (`test/zip64-writer-structural.test.ts`) validating forced-ZIP64 EOCD/locator/extra-field emission and typed error handling for malformed ZIP64 locator paths.
- Deterministic property-based parser boundary suite (`test/fuzz-property-boundaries.test.ts`) for TAR octal/NUL/space numeric fields, ZIP EOCD comment mutations, gzip optional header sections, and web URL `maxInputBytes` abort behavior.
- Unicode Trojan Source safety scanner (`scripts/unicode-safety-check.mjs`) plus deterministic test coverage (`test/unicode-safety-check.test.ts`) to fail on bidi override/isolation control code points in tracked text files.

### Changed

- Web adapter URL behavior is now explicitly hardened: non-HTTPS URL inputs are rejected before fetch, and `maxInputBytes` overflow paths fail fast with bounded cancellation during full-fetch.

### Tooling / CI

- Added dev-only `@playwright/test` to run real-browser web entrypoint falsification tests via `npm run test:browser`.
- Added dev-only `fast-check` for deterministic, seed-pinned property tests integrated into `npm run test`.
- Added `npm run unicode:check` into `npm run check` to enforce Unicode directionality control hygiene with file/line/codepoint diagnostics.
- Added `.github/workflows/browser-smoke.yml` (scheduled + manual) to run Chromium, Firefox, and WebKit browser smoke without making it a required merge check yet.
- Added fixture integrity manifest enforcement (`test/fixtures/security-fixture-hashes.json`) plus `npm run fixtures:hashes:check` to fail on missing/unexpected/changed hashes for third-party and security-sensitive fixtures.
- `npm run format:check` now excludes Playwright artifact directories (`test-results/`, `playwright-report/`) so browser smoke runs do not cause false formatting failures.
- Stabilized the web URL budget property proof (`test/fuzz-property-boundaries.test.ts`) by replacing a fixed sleep with bounded close-state waiting, removing scheduler-induced flake in deterministic check runs.

## 0.5.0

### Added

- Web runtime entrypoint `@ismail-elkorchi/bytefold/web` / `./web` with explicit URL full-fetch semantics (no HTTP range sessions in web adapter).
- Blob/File archive input support (`inputKind: "blob"`) across core and runtime adapters, including seekable ZIP reads via `BlobRandomAccess`.
- Regression tests for Blob ZIP bounded-read behavior and web adapter URL behavior (`test/web-adapter.test.ts`).
- Browser bundle contract check `npm run web:check` and deterministic proof test (`test/web-check.test.ts`).
- Monthly low-noise Dependabot policy (`.github/dependabot.yml`) with grouped updates and one open PR per ecosystem.

### Changed

- Compression capabilities schema/runtime model now includes `runtime: "web"` when browser-like globals are detected.
- Support matrix contracts now include Web runtime invariants and snapshot enforcement.
- Web compression capability reporting now probes constructor acceptance per algorithm/mode (`CompressionStream` vs `DecompressionStream`) instead of roundtrip probing, so reports track the actual runtime-exposed algorithm strings.
- Windows fixture handling is byte-stable via repository-level line-ending policy (`.gitattributes`) to prevent CRLF/LF expectation drift.
- TAR octal parsing now removes regex-based truncation in security-sensitive paths while preserving legacy parse semantics through deterministic parity tests (`test/null-terminated-utf8.test.ts`).
- XZ BCJ expected-output checks now use pinned digest/size assertions instead of committed prepared ELF outputs.

### Tooling / CI

- GitHub Actions pipelines were hardened for PR-first development: SHA-pinned actions were refreshed to current majors (including CodeQL v4), least-privilege permissions were tightened, and deterministic tracked-file churn checks were enforced in CI/release workflows.
- Scorecards workflow permissions were moved from workflow-level write scopes to job-level write scopes so `publish_results: true` satisfies `ossf/scorecard-action` restrictions.
- Added GitHub-recognized `.github/SECURITY.md` with explicit supported-version and disclosure-policy links for Security Overview/Scorecards trust signals.

## 0.4.0

### Breaking changes

Error JSON `context` no longer duplicates top-level keys. The serializer now blocks these keys in `context`:

- `schemaVersion`
- `name`
- `code`
- `message`
- `hint`
- `context`
- optional top-level keys when present (`entryName`, `method`, `offset`, `algorithm`)

### Added

- `sanitizeErrorContext` utility for consistent error JSON context sanitization across subsystems.
- Regression coverage for no-shadow contracts in `test/error-json-ambiguity.test.ts`.
- Precedence proof tests in `test/option-precedence.test.ts` and mirrored smoke checks in `test/deno.smoke.ts` and `test/bun.smoke.ts`.

### Clarified

- `SPEC.md` now states deterministic precedence rules for `safetyProfile` vs `limits` and links directly to the precedence tests.

## 0.3.0

### Breaking changes

Public option fields were renamed to truth-conditional forms to reduce caller errors.

| Old field | New field |
| --- | --- |
| `strict` | `isStrict` |
| `storeEntries` | `shouldStoreEntries` |
| `deterministic` | `isDeterministic` |
| `forceZip64` | `shouldForceZip64` |
| `allowSymlinks` | `shouldAllowSymlinks` |
| `preserveComments` | `shouldPreserveComments` |
| `preserveTrailingBytes` | `shouldPreserveTrailingBytes` |
| `http.snapshot` | `http.snapshotPolicy` |
| `seekable` | `sinkSeekabilityPolicy` |

No runtime behavior changed beyond interpreting the renamed option fields.
