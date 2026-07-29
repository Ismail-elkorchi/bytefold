import { openArchive } from "@ismail-elkorchi/bytefold";
import { isMain, makeZipBytes, writableCollector } from "./_helpers.mjs";

export async function run() {
  const inputBytes = await makeZipBytes([
    { name: "b/file-b.txt", content: "beta" },
    { name: "a/file-a.txt", content: "alpha" },
  ]);

  const reader = await openArchive(inputBytes, { safetyProfile: "strict" });
  try {
    if (!reader.normalizeToWritable) {
      throw new Error("normalizeToWritable is unavailable for this format.");
    }

    const collector = writableCollector();
    const report = await reader.normalizeToWritable(collector.writable, {
      isDeterministic: true,
    });
    const normalizedBytes = collector.toBytes();

    const payload = {
      isSuccessful: report.isSuccessful,
      outputBytes: normalizedBytes.byteLength,
      warningCount: report.summary.warningCount,
      errorCount: report.summary.errorCount,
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
