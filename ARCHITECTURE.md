# ARCHITECTURE

## Module map

- `src/index.ts`: small public façade for unified archive and compression operations.
- `src/archive/index.ts`: archive façade; contracts, opening, writing, and runtime transport coordination live in separate modules under `src/archive/**`.
- `src/zip/**`, `src/tar/**`: format-specific parsing and writing.
- `src/compress/**`: public compression façade, capability policy, and transform orchestration.
- `src/compression/**`: backend selection and pure-JS codecs (XZ, bzip2, Deflate64).
- `src/streams/**`: stream utilities, adapters, and emission invariants.
- `src/runtime/**`: stable root facades selected by package export conditions.
- `src/node/**`, `src/deno/**`, `src/bun/**`, `src/web/**`: internal transport adapters.

## Data flow (read path)

1. Input bytes/stream → `openArchive` detection.
2. Format reader parses headers and yields entries.
3. Entry `open()` returns a `ReadableStream` that composes: decompressor → limits → CRC → progress.
4. Callers consume entry streams; the advanced Node ZIP API can extract to the filesystem.

## Data flow (write path)

1. Writer constructs headers and entry metadata.
2. Payloads stream through compressors and into the sink.
3. `close()` writes archive trailers; `abort()` propagates through any
   compression transform and releases the sink without finalization.

## Tradeoffs (why this shape)

- Pure-JS codec implementations prioritize portability and deterministic behavior
  over native-addon peak throughput.
- Runtime selection happens at package resolution. Every condition exposes the
  same facade, and the Node condition loads `node:*` code only when archive
  opening needs the Node transport.
- Format-specific APIs are opt-in subpaths; the root does not duplicate the
  full ZIP/TAR export surfaces.
- Safety profiles bias toward explicit typed failures for untrusted input rather
  than permissive best-effort extraction.

## Extension points

- Add a compression algorithm: implement codec in `src/compression/**`, register in `src/compression/streams.ts`, extend `src/compress/types.ts`, and add tests.
- Add an archive format: implement parser/writer in `src/{format}/**`, hook detection in `src/archive/**`, and add tests.
- Add XZ filters/checks: extend `src/compression/xz.ts` and fixture-backed tests.

## Forbidden couplings

- Default entrypoints must not import `node:*` at module evaluation.
- Pure-js codecs must not depend on `src/node/**`.
- Format-specific modules must not import test or script code.
- Compression core must not depend on archive orchestration.
- Public option types must not carry private runtime state; adapters pass
  seekability and preflight data through internal context APIs.
