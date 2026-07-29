import { ArchiveError, openArchive } from "@ismail-elkorchi/bytefold";
import { ZipError } from "@ismail-elkorchi/bytefold/zip";
import { isMain } from "./_helpers.mjs";

export async function run() {
  try {
    await openArchive(new TextEncoder().encode("not-an-archive"), { safetyProfile: "strict" });
    throw new Error("Expected unsupported input to fail.");
  } catch (error) {
    if (!(error instanceof ArchiveError || error instanceof ZipError)) {
      throw error;
    }

    const payload = {
      name: error.name,
      code: error.code,
      message: error.message,
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  }
}

if (isMain(import.meta.url)) {
  await run();
}
