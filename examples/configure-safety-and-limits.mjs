/**
 * Goal: Show how safety profiles and explicit limits change archive audit outcomes.
 * Prereqs:
 * - Run from repo root after `npm run build`.
 * Run:
 * - `node examples/configure-safety-and-limits.mjs`
 * Expected output:
 * - JSON object with `{ isSuccessful: true, compatibleIsSafe, strictFailureCode }`.
 * Safety notes:
 * - Uses in-memory fixtures only; no filesystem or network access.
 */
import { ArchiveError, openArchive } from "../dist/index.js";
import { ZipError } from "../dist/zip/index.js";
import { makeZipBytes } from "./_helpers.mjs";

export async function run() {
  const bytes = await makeZipBytes([
    { name: "safe/readme.txt", content: "alpha" },
    { name: "safe/guide.txt", content: "beta" },
  ]);

  const compatReader = await openArchive(bytes, { safetyProfile: "compatible" });
  try {
    const compatReport = await compatReader.audit();
    const { strictFailureCode, strictFailureMessage } = await captureStrictFailure(bytes);

    const payload = {
      isSuccessful: true,
      compatibleIsSafe: compatReport.isSafe,
      strictFailureCode,
      strictFailureMessage,
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  } finally {
    await compatReader.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await run();
}

async function captureStrictFailure(bytes) {
  try {
    const reader = await openArchive(bytes, {
      safetyProfile: "strict",
      limits: {
        maxUncompressedEntryBytes: 4,
        maxTotalUncompressedBytes: 8,
      },
    });
    await reader.close();
    throw new Error("Expected strict limits to fail.");
  } catch (error) {
    if (!(error instanceof ArchiveError || error instanceof ZipError)) {
      throw error;
    }
    return {
      strictFailureCode: error.code,
      strictFailureMessage: error.message,
    };
  }
}
