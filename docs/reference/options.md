# Reader and writer options

The exported TypeScript types are the exact option contract. This page explains
which options usually matter.

## Safety profiles

- `compatible`: keep interoperability highest and surface more conditions as
  warnings.
- `strict`: safer default for trusted automation and CI pipelines.
- `untrusted`: strongest default posture for untrusted, user-supplied, or
  internet-facing archives.

Profiles set defaults. They do not replace explicit `limits` when a workflow
needs hard ceilings.

## Reader options

- `safetyProfile`: `compatible | strict | untrusted`
- `limits`: `maxEntries`, `maxUncompressedEntryBytes`, `maxTotalUncompressedBytes`, `maxTotalDecompressedBytes`, `maxInputBytes`, `maxCompressionRatio`, `maxDictionaryBytes`, `maxXzDictionaryBytes`, `maxXzBufferedBytes`, `maxXzIndexRecords`, `maxXzIndexBytes`, `maxXzPreflightBlockHeaders`, `maxZipCentralDirectoryBytes`, `maxZipCommentBytes`, `maxZipEocdSearchBytes`, `maxBzip2BlockSize`
- `format`: explicit format hint for `openArchive(input, { format })`
- `filename`: filename hint used by `format: "auto"` detection
- `inputKind`: optional hint for source kind (`bytes | stream | file | url | blob`) in adapters that support it
- `signal`: `AbortSignal` for cancellation
- `password`: password for encrypted ZIP where supported
- `url.allowHttp`: opt into insecure `http:` archive URLs in Node, Bun, and Deno; web remains HTTPS-only
- `zip`: ZIP-reader tuning options for advanced read/audit flows
- `tar`: TAR-reader tuning options for advanced read/audit flows
- Brotli ambiguity: when no filename hint is available, set `format: "br"` for single-file Brotli input or `format: "tar.br"` for TAR+Brotli input

### Reader options that matter first

- `safetyProfile`: start here before fine-tuning limits.
- `limits.maxUncompressedEntryBytes`: bound a single large extracted file.
- `limits.maxTotalUncompressedBytes`: bound total archive payload size.
- `limits.maxInputBytes`: bound source bytes read from local/network inputs.
- `limits.maxCompressionRatio`: catch compression-bomb style expansion.
- `zip.shouldStoreEntries`: disable eager entry caching for one-pass scans.
- `zip.http.snapshotPolicy`: tighten HTTP range consistency for remote ZIPs.

## Writer options (`createArchiveWriter(format, writable, options?)`)

- `format`: output archive format (`zip`, `tar`, `tgz`, `tar.gz`, `tar.zst`, `tar.br`)
- `ArchiveWriterFormat` contains only archive/container formats. Use `createCompressor()` for raw gzip, Brotli, or Zstandard output; bzip2 and XZ remain read-only.
- `add(name, source, options?)` requires an explicit source. Use an empty `Uint8Array` for directories and links.
- `close()` finalizes the archive. `abort(reason?)` releases the destination without writing archive trailers; call it after an add or source failure.
- After `close()` or `abort()` succeeds, later terminal calls are no-ops and later `add()` calls reject.
- ZIP writer options are flat: `shouldForceZip64`, `defaultMethod`, `sinkSeekabilityPolicy`, and `signal`.
- TAR writer options are flat: `isDeterministic` and `signal`.
- Layered TAR compression tuning uses `compression: { level?, quality? }`.
- Writer options and per-entry options are selected by the literal format, so ZIP-only and TAR-only fields cannot be mixed.
- Encryption, progress callbacks, and other format-specific controls remain on the advanced `/zip` API instead of leaking through the unified façade.

## Compression options

- `getCompressionCapabilities()` reports `canCompress`, `canDecompress`, and the
  selected backend for each algorithm in the current runtime.
- `createCompressor()` accepts `CompressorOptions`. `level` is valid for gzip/deflate (`-1` through `9`) and Zstandard (`-131072` through `22`); `quality` is valid for Brotli (`0` through `11`). Tuning is rejected when the selected Web Compression Streams backend cannot apply it.
- `createDecompressor()` accepts `DecompressorOptions`. Direct ceilings are `maxOutputBytes`, `maxCompressionRatio`, `maxDictionaryBytes`, and `maxBufferedInputBytes`.
- `limits` on a decompressor is narrowed to `DecompressionLimits`, containing only output, ratio, dictionary, XZ-buffer/index, and bzip2-block ceilings. Direct scalar values take precedence over the corresponding `limits` value.
- Invalid options fail synchronously with `COMPRESSION_INVALID_OPTIONS`. Any decompression ceiling failure uses `COMPRESSION_RESOURCE_LIMIT`.
