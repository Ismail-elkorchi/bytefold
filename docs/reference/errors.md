# Errors

Bytefold throws three domain error classes:

| Class | Domain |
| --- | --- |
| `ArchiveError` | Detection, unified archive operations, and archive-wide safety |
| `CompressionError` | Codec availability, invalid options, corrupt streams, and resource limits |
| `ZipError` | ZIP parsing, encryption, entry access, and ZIP-specific limits |

Each error has a stable `code`, a human-readable `message`, and JSON-safe
`context`. Use the code for control flow:

```ts
try {
  await reader.assertSafe();
} catch (error) {
  if (error instanceof ArchiveError && error.code === "ARCHIVE_AUDIT_FAILED") {
    rejectUpload(error.context);
  } else {
    throw error;
  }
}
```

`audit()` and `normalizeToWritable()` report issues instead of throwing for every
problem they discover. Opening, parsing, entry streaming, and writing can still
throw immediately when continuing would be invalid or unsafe.

Frequently handled codes include:

- `ARCHIVE_UNSUPPORTED_FORMAT`
- `ARCHIVE_AUDIT_FAILED`
- `COMPRESSION_UNSUPPORTED_ALGORITHM`
- `COMPRESSION_RESOURCE_LIMIT`
- `ZIP_PASSWORD_REQUIRED`
- `ZIP_BAD_PASSWORD`
- `ZIP_AUTH_FAILED`
- `ZIP_LIMIT_EXCEEDED`

The exported TypeScript code unions are the complete machine-readable reference.
See [SPEC.md](../../SPEC.md#error-model) for serialization guarantees.
