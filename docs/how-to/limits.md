# Choose safety profiles and resource limits

A safety profile selects defaults:

- `compatible` favors interoperability with unusual but valid archives.
- `strict` is the default for controlled inputs.
- `untrusted` applies tighter defaults for uploaded or remote archives.

Application limits override individual profile defaults:

```ts
import { openArchive } from "@ismail-elkorchi/bytefold";

const reader = await openArchive(input, {
  safetyProfile: "untrusted",
  limits: {
    maxInputBytes: 128 * 1024 * 1024,
    maxEntries: 10_000,
    maxUncompressedEntryBytes: 64 * 1024 * 1024,
    maxTotalUncompressedBytes: 512 * 1024 * 1024,
    maxCompressionRatio: 200,
  },
});

try {
  await reader.assertSafe();
  // Read accepted entries.
} finally {
  await reader.close();
}
```

Set both per-entry and total limits. `maxInputBytes` bounds source transfer,
while decompressed-size and ratio limits bound expansion. Some formats expose
enough metadata to reject during `openArchive()`; others fail while auditing or
streaming. Handle typed limit errors around the whole operation.

See the [options reference](../reference/options.md) for format-specific limits
and [`examples/configure-safety-and-limits.mjs`](../../examples/configure-safety-and-limits.mjs)
for a runnable comparison.
