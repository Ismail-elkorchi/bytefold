# Inspect a browser upload

The package root selects the browser implementation and accepts `Blob` and
`File` objects directly:

```ts
import { openArchive } from "@ismail-elkorchi/bytefold";

const file = input.files?.[0];
if (!file) throw new Error("Choose an archive");

const reader = await openArchive(file, { safetyProfile: "untrusted" });

try {
  const report = await reader.audit();
  if (!report.isSafe) {
    console.error(report.issues);
    return;
  }

  for await (const entry of reader.entries()) {
    console.log({
      name: entry.name,
      size: entry.size,
      isDirectory: entry.isDirectory,
      isSymlink: entry.isSymlink,
    });
  }
} finally {
  await reader.close();
}
```

The browser adapter reads `Blob` ZIP inputs with random access. URL inputs must
use HTTPS and are fully fetched before opening. It does not write to the user's
filesystem; the application decides what to do with accepted entry streams.

Keep typed archive errors intact when presenting failures so unsupported formats,
password requirements, and unsafe archives do not become an indistinguishable
generic upload error.

Runnable version: [`examples/inspect-upload-in-browser.mjs`](../../examples/inspect-upload-in-browser.mjs).
