# AGENTS

## Required

1. Run `npm run check` before declaring work complete and report pass or fail.
2. Keep runtime dependencies at zero. Do not add WASM, native addons, or runtime shell-outs.
3. Keep default entrypoints free of `node:*` imports at module-evaluation time.
4. Preserve strict TypeScript and cross-runtime behavior for Node >= 24, Deno, Bun, and Web.
5. Keep tests deterministic and offline.
6. Never mutate a `Uint8Array` after enqueueing it to a `ReadableStream`.
7. Keep format-specific logic inside its designated archive or compression module.

## Changes

- Add focused tests for bug fixes and behavior changes.
- Update public documentation and `CHANGELOG.md` when users need to understand a change.
- New compression algorithms belong in compression types, streams, the codec registry, and compression tests.
- New archive formats belong in `src/archive/**`, format types/modules, and archive tests.
- New XZ filters or checks belong in `src/compression/xz.ts` and XZ conformance tests.

## Documentation

- `README.md` is the front door.
- `docs/` contains tutorials, how-to guides, and reference pages.
- `SPEC.md` describes public behavior; `ARCHITECTURE.md` explains internal design.
- Public docs must not contain private workspace references, YAML frontmatter, or invisible Unicode selectors.

## Releases

- Breaking changes are allowed during 0.x when tests, public contracts, and changelog guidance are updated together.
- Do not weaken error codes, schema versions, or report shapes without migration guidance.
