# bytefold

`bytefold` reads, audits, normalizes, and writes archives through Web Streams.
It runs on Node, Deno, Bun, and browsers without runtime dependencies.

Supported containers include ZIP and TAR, with gzip, bzip2, XZ, Zstandard, and
Brotli compression where the runtime provides the required codec. See the
[format and runtime table](SPEC.md#format-and-runtime-support)
for exact coverage.

## Install

```sh
npm install @ismail-elkorchi/bytefold
deno add jsr:@ismail-elkorchi/bytefold
```

## Read an untrusted archive

```ts
import { readFile } from "node:fs/promises";
import { openArchive } from "@ismail-elkorchi/bytefold";

const input = await readFile("./archive.zip");
const reader = await openArchive(input, { safetyProfile: "untrusted" });

try {
  const report = await reader.audit();
  if (!report.isSafe) {
    console.error(report.issues);
    throw new Error("Archive rejected");
  }

  for await (const entry of reader.entries()) {
    if (entry.isDirectory || entry.isSymlink) continue;
    const bytes = await new Response(await entry.open()).arrayBuffer();
    console.log(entry.name, bytes.byteLength);
  }
} finally {
  await reader.close();
}
```

Audit before opening entry streams when the input is not trusted. Add explicit
resource limits for internet-facing workflows; safety profiles provide defaults,
not knowledge of your application's budget.

## Entry points

| Import | Use it for |
| --- | --- |
| `@ismail-elkorchi/bytefold` | Unified archive and compression APIs |
| `@ismail-elkorchi/bytefold/node` | Node files, URLs, and extraction |
| `@ismail-elkorchi/bytefold/deno` | Deno files and URLs |
| `@ismail-elkorchi/bytefold/bun` | Bun files and URLs |
| `@ismail-elkorchi/bytefold/web` | Browser `Blob`, streams, and HTTPS URLs |
| `@ismail-elkorchi/bytefold/zip` | Advanced ZIP readers, writers, errors, and codecs |
| `@ismail-elkorchi/bytefold/tar` | Advanced TAR readers and writers |
| `@ismail-elkorchi/bytefold/compress` | Raw compression streams and runtime capabilities |

The package is ESM-only and requires Node 24 or newer when used on Node.

## Security

Archive paths, symlinks, compressed sizes, and headers are attacker-controlled
input. Use the `untrusted` profile, set limits, inspect audit issues, and keep
the reader lifecycle inside `try`/`finally`.

Password-protected ZIP support is for interoperability. Traditional ZipCrypto
is weak and should not be treated as confidential storage.

See [SECURITY.md](SECURITY.md) for the threat model and private vulnerability
reporting.

## Documentation

- [Task guides and API reference](docs/index.md)
- [Breaking-change history and migration guide](MIGRATION.md)
- [Public behavior and format coverage](SPEC.md)
- [Internal architecture](ARCHITECTURE.md)
