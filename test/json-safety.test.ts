import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createArchiveWriter,
  openArchive,
  type ArchiveAuditReport,
  type ArchiveDetectionReport,
  type ArchiveNormalizeReport
} from '@ismail-elkorchi/bytefold';
import {
  getCompressionCapabilities,
  type CompressionCapabilities
} from '@ismail-elkorchi/bytefold/compress';

const encoder = new TextEncoder();

test('JSON-safe reports stringify without bigint leakage', async () => {
  const zipBytes = await buildArchive('zip', 'zip.txt', 'zip data');
  const zipReader = await openArchive(zipBytes);
  assert.ok(zipReader.detection);
  assertJsonSafe('detection report (zip)', zipReader.detection);
  assertDetectionShape(zipReader.detection);

  const zipAudit = await zipReader.audit();
  assertJsonSafe('zip audit report', zipAudit);
  assertAuditShape(zipAudit);

  assert.ok(zipReader.normalizeToWritable, 'zip normalizeToWritable missing');
  const zipNormReport = await normalize(zipReader);
  assertJsonSafe('zip normalize report', zipNormReport);
  assertNormalizeShape(zipNormReport);

  const tarBytes = await buildArchive('tar', 'tar.txt', 'tar data');
  const tarReader = await openArchive(tarBytes);
  assert.ok(tarReader.detection);
  assertJsonSafe('detection report (tar)', tarReader.detection);
  assertDetectionShape(tarReader.detection);

  const tarAudit = await tarReader.audit();
  assertJsonSafe('tar audit report', tarAudit);
  assertAuditShape(tarAudit);

  assert.ok(tarReader.normalizeToWritable, 'tar normalizeToWritable missing');
  const tarNormReport = await normalize(tarReader);
  assertJsonSafe('tar normalize report', tarNormReport);
  assertNormalizeShape(tarNormReport);

  const caps = getCompressionCapabilities();
  assertJsonSafe('compression capabilities report', caps);
  assertCapabilitiesShape(caps);
});

async function buildArchive(format: 'zip' | 'tar', name: string, contents: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      chunks.push(chunk);
    }
  });
  const writer = createArchiveWriter(format, writable);
  await writer.add(name, encoder.encode(contents));
  await writer.close();
  return concatChunks(chunks);
}

async function normalize(reader: {
  normalizeToWritable?: (
    writable: WritableStream<Uint8Array>,
    options?: { isDeterministic?: boolean }
  ) => Promise<ArchiveNormalizeReport>;
}): Promise<ArchiveNormalizeReport> {
  const chunks: Uint8Array[] = [];
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      chunks.push(chunk);
    }
  });
  const normalizeToWritable = reader.normalizeToWritable?.bind(reader);
  if (!normalizeToWritable) throw new Error('normalizeToWritable missing');
  return normalizeToWritable(writable, { isDeterministic: true });
}

function assertJsonSafe(label: string, value: unknown): void {
  assert.equal(containsBigInt(value), false, `${label} contains bigint values before stringify`);
  let json = '';
  assert.doesNotThrow(() => {
    json = JSON.stringify(value);
  }, `${label} failed to stringify`);
  const parsed = JSON.parse(json) as unknown;
  assert.equal(containsBigInt(parsed), false, `${label} contains bigint values after stringify`);
}

function assertDetectionShape(report: ArchiveDetectionReport): void {
  assert.deepEqual(Object.keys(report).sort(), ['confidence', 'detected', 'inputKind', 'notes']);
  assert.ok(report.inputKind, 'detection report missing inputKind');
  assert.ok(report.detected, 'detection report missing detected');
  assert.ok(Array.isArray(report.detected.layers), 'detection report missing detected.layers');
  assert.ok(report.confidence, 'detection report missing confidence');
  assert.ok(Array.isArray(report.notes), 'detection report missing notes');
}

function assertAuditShape(report: ArchiveAuditReport): void {
  assert.deepEqual(Object.keys(report).sort(), ['isSafe', 'issues', 'summary']);
  assert.equal(typeof report.isSafe, 'boolean', 'audit report missing isSafe');
  assert.equal(typeof report.summary.entryCount, 'number', 'audit report missing summary.entryCount');
  assert.equal(typeof report.summary.warningCount, 'number', 'audit report missing summary.warningCount');
  assert.equal(typeof report.summary.errorCount, 'number', 'audit report missing summary.errorCount');
  assert.ok(Array.isArray(report.issues), 'audit report missing issues');
}

function assertNormalizeShape(report: ArchiveNormalizeReport): void {
  assert.deepEqual(Object.keys(report).sort(), ['isSuccessful', 'issues', 'summary']);
  assert.equal(typeof report.isSuccessful, 'boolean', 'normalize report missing isSuccessful');
  assert.equal(typeof report.summary.entryCount, 'number', 'normalize report missing summary.entryCount');
  assert.equal(typeof report.summary.outputEntryCount, 'number', 'normalize report missing summary.outputEntryCount');
  assert.equal(typeof report.summary.droppedEntryCount, 'number', 'normalize report missing summary.droppedEntryCount');
  assert.equal(typeof report.summary.renamedEntryCount, 'number', 'normalize report missing summary.renamedEntryCount');
  assert.equal(typeof report.summary.warningCount, 'number', 'normalize report missing summary.warningCount');
  assert.equal(typeof report.summary.errorCount, 'number', 'normalize report missing summary.errorCount');
  assert.ok(Array.isArray(report.issues), 'normalize report missing issues');
}

function assertCapabilitiesShape(report: CompressionCapabilities): void {
  assert.deepEqual(Object.keys(report).sort(), ['algorithms', 'limitations', 'runtime']);
  assert.ok(report.runtime, 'capabilities report missing runtime');
  assert.ok(report.algorithms && typeof report.algorithms === 'object', 'capabilities report missing algorithms');
  assert.ok(Array.isArray(report.limitations), 'capabilities report missing limitations');
}

function containsBigInt(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'bigint') return true;
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => containsBigInt(item, seen));
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    if (containsBigInt(item, seen)) return true;
  }
  return false;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
