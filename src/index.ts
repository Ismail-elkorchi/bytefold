/**
 * Primary bytefold entrypoint exports for archive and compression APIs.
 */
/** Archive open/read/write primitives and adapters. */
export * from './archive/index.js';
/** Typed archive error class. */
export { ArchiveError } from './archive/errors.js';
/** Stable archive error code union. */
export type { ArchiveErrorCode } from './archive/errors.js';
/** Archive report/input/options/domain types. */
export type {
  ArchiveAuditReport,
  ArchiveDetectionReport,
  ArchiveEntry,
  ArchiveFormat,
  ArchiveInputKind,
  ArchiveIssue,
  ArchiveIssueCode,
  ArchiveIssueSeverity,
  ArchiveLimits,
  ArchiveNormalizeReport,
  ArchiveOpenOptions,
  ArchiveTarOpenOptions,
  ArchiveZipOpenOptions,
  SafetyProfile
} from './archive/types.js';
/** ZIP issue codes that may appear in unified archive reports. */
export type { ZipIssueCode } from './types.js';
/** ZIP error and warning codes that may appear in unified archive reports. */
export type { ZipErrorCode, ZipWarningCode } from './errors.js';
/** Resource-limit policy type shared across profiles. */
export type { ResourceLimits } from './limits.js';
/** Recursive JSON value types used by issue details and serialized contracts. */
export type { JsonObject, JsonPrimitive, JsonValue } from './json.js';

/** Compression capability and stream-transform APIs. */
export * from './compress/index.js';
