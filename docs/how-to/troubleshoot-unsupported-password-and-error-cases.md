# Handle typed archive errors

Match error classes and stable codes; do not retry malformed input with random
option changes:

```ts
import { ArchiveError, openArchive } from "@ismail-elkorchi/bytefold";
import { CompressionError } from "@ismail-elkorchi/bytefold/compress";
import { ZipError } from "@ismail-elkorchi/bytefold/zip";

try {
  const reader = await openArchive(input, { safetyProfile: "strict" });
  try {
    await reader.assertSafe();
  } finally {
    await reader.close();
  }
} catch (error) {
  if (
    error instanceof ArchiveError ||
    error instanceof CompressionError ||
    error instanceof ZipError
  ) {
    console.error(error.code, error.message, error.context);
  } else {
    throw error;
  }
}
```

Common distinctions:

- `ARCHIVE_UNSUPPORTED_FORMAT`: detection could not identify a supported input.
- `COMPRESSION_UNSUPPORTED_ALGORITHM`: the current runtime lacks the codec.
- `ZIP_PASSWORD_REQUIRED`: a password was not supplied.
- `ZIP_BAD_PASSWORD`: the supplied password was rejected.
- `ZIP_AUTH_FAILED`: authenticated decryption failed its integrity check.
- Codes ending in `LIMIT_EXCEEDED`, plus `COMPRESSION_RESOURCE_LIMIT`, indicate
  configured resource ceilings rather than generic corruption.

Use [`getCompressionCapabilities()`](../reference/options.md#compression-options)
when selecting a compression algorithm dynamically.

Runnable version: [`examples/troubleshoot-errors.mjs`](../../examples/troubleshoot-errors.mjs).
