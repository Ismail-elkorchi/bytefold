import { ArchiveError, openArchive } from "@ismail-elkorchi/bytefold";
import { ZipError } from "@ismail-elkorchi/bytefold/zip";
import { isMain, makeZipBytes } from "./_helpers.mjs";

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

if (isMain(import.meta.url)) {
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
