# Audit before reading entries

Use `audit()` as the gate between accepting an archive and consuming its
contents:

```ts
import { openArchive } from "@ismail-elkorchi/bytefold";

const reader = await openArchive(bytes, { safetyProfile: "untrusted" });

try {
  const report = await reader.audit();
  if (!report.isSafe) {
    for (const issue of report.issues) {
      console.error(issue.code, issue.entryName, issue.message);
    }
    throw new Error("Archive rejected");
  }

  for await (const entry of reader.entries()) {
    if (entry.isDirectory || entry.isSymlink) continue;
    const content = await new Response(await entry.open()).arrayBuffer();
    // Process content only after the audit has passed.
  }
} finally {
  await reader.close();
}
```

`assertSafe()` is available when only a thrown error is needed:

```ts
await reader.assertSafe();
```

For untrusted input, do not use `compatible` merely to make warnings disappear.
Choose explicit [resource limits](limits.md) for your application and retain the
issue list when explaining a rejection.

Runnable version: [`examples/audit-before-extract.mjs`](../../examples/audit-before-extract.mjs).
