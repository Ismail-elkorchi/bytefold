/**
 * Goal: Demonstrate stable error codes for unsupported archive input.
 * Prereqs:
 * - Run from repo root after `npm run build`.
 * Run:
 * - `node examples/troubleshoot-errors.mjs`
 * Expected output:
 * - JSON object with `{ isSuccessful: true, name, code, message }`.
 * Safety notes:
 * - Uses an in-memory invalid payload; no filesystem or network access.
 */
import { ArchiveError, openArchive } from "../dist/index.js";
import { ZipError } from "../dist/zip/index.js";

export async function run() {
  try {
    await openArchive(new TextEncoder().encode("not-an-archive"), { safetyProfile: "strict" });
    throw new Error("Expected unsupported input to fail.");
  } catch (error) {
    if (!(error instanceof ArchiveError || error instanceof ZipError)) {
      throw error;
    }

    const payload = {
      isSuccessful: true,
      name: error.name,
      code: error.code,
      message: error.message,
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await run();
}
