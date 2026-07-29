# Normalize archives for stable output

Normalization rewrites supported archive formats with deterministic ordering and
metadata:

```ts
import { openArchive } from "@ismail-elkorchi/bytefold";

const reader = await openArchive(bytes, { safetyProfile: "strict" });

try {
  if (!reader.normalizeToWritable) {
    throw new Error(`${reader.format} cannot be normalized`);
  }

  const report = await reader.normalizeToWritable(output, {
    isDeterministic: true,
  });

  if (!report.isSuccessful) {
    console.error(report.issues);
    throw new Error("Normalization failed");
  }
} finally {
  await reader.close();
}
```

The optional `normalizeToWritable` member is the capability check. Single-file
compressed streams do not advertise normalization. A completed output stream is
not enough to establish success; inspect `isSuccessful` and `issues`.

Runnable version: [`examples/normalize-for-diffs.mjs`](../../examples/normalize-for-diffs.mjs).
