import { openArchive } from "@ismail-elkorchi/bytefold";
import { isMain, makeZipBytes, streamToUint8Array } from "./_helpers.mjs";

export async function run() {
  const bytes = await makeZipBytes([
    { name: "safe/file-a.txt", content: "alpha" },
    { name: "safe/file-b.txt", content: "beta" },
  ]);

  const reader = await openArchive(bytes, { safetyProfile: "untrusted" });
  try {
    const report = await reader.audit();
    if (!report.isSafe) {
      throw new Error("Expected audit to pass in fixture example.");
    }

    const extracted = [];
    for await (const entry of reader.entries()) {
      if (entry.isDirectory || entry.isSymlink) continue;
      const contentBytes = await streamToUint8Array(await entry.open());
      extracted.push({
        name: entry.name,
        bytes: contentBytes.length,
      });
    }

    const payload = {
      isSafe: report.isSafe,
      extracted,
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
