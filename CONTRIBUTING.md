# Contributing

Use Node 24 or newer. The full check also requires Deno and Bun.

Keep runtime dependencies at zero. Runtime code must not use WASM, native
addons, or shell commands, and tests must remain deterministic and offline.

For a change:

1. Make a focused change.
2. Add or update tests for changed behavior.
3. Update user documentation when the public behavior changes.
4. Run `npm run check:fast` while iterating.
5. Run `npm run check` before opening a pull request.

`check:fast` covers linting, builds, and Node tests. `check` adds Deno, Bun, JSR,
the browser bundle, examples, and the packed package.
