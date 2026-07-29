/**
 * Public archive facade.
 *
 * Runtime adapters use the internal opening service directly so transport and
 * seekability details never leak into the public options contract.
 */
export { openArchive } from './open.js';
export { createArchiveWriter } from './writer.js';
export type {
  ArchiveAuditOptions,
  ArchiveDataInput,
  ArchiveNormalizeOptions,
  ArchiveReader,
  ArchiveWriter,
  ArchiveWriterAddOptions,
  ArchiveWriterEntryType,
  ArchiveWriterFormat,
  ArchiveWriterOptions,
  ArchiveWriterSource,
  ArchiveWriterZip64Mode
} from './contracts.js';
