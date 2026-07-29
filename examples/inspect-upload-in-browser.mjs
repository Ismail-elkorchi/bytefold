import { openArchive } from "../dist/runtime/web.js";
import { isMain, makeZipBytes } from "./_helpers.mjs";

export async function run() {
  const bytes = await makeZipBytes([
    { name: "upload/readme.txt", content: "browser upload fixture" },
  ]);

  const uploadedFile = new Blob([bytes], { type: "application/zip" });
  const reader = await openArchive(uploadedFile, { safetyProfile: "untrusted" });
  try {
    const report = await reader.audit();
    if (!report.isSafe) {
      throw new Error("Uploaded archive failed its safety audit.");
    }

    const entries = [];
    for await (const entry of reader.entries()) {
      entries.push({
        name: entry.name,
        size: entry.size.toString(),
      });
    }

    const payload = {
      format: reader.format,
      isSafe: report.isSafe,
      entries,
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  } finally {
    await reader.close();
  }
}

if (isMain(import.meta.url)) {
  await run();
}
