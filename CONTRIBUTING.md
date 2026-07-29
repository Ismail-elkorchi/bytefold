# Contributing

## Requirements

- Node >= 24
- Deno and Bun for the full cross-runtime check
- No runtime dependencies, WASM, native addons, or runtime shell-outs
- Deterministic, offline tests

## Workflow

1. Make a focused change.
2. Add or update tests for changed behavior.
3. Update user documentation and `CHANGELOG.md` when the change is user-visible.
4. Run `npm run check:fast` while iterating.
5. Run `npm run check` before opening a pull request.

`npm run check:fast` covers linting, builds, and the Node test suite. The full check adds Deno, Bun, JSR, web-bundle, and package-install verification.
