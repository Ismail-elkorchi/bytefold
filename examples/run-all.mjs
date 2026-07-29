import assert from "node:assert/strict";
import { run as runInspectBrowser } from "./inspect-upload-in-browser.mjs";
import { run as runAuditBeforeExtract } from "./audit-before-extract.mjs";
import { run as runConfigureSafetyAndLimits } from "./configure-safety-and-limits.mjs";
import { run as runNormalizeForDiffs } from "./normalize-for-diffs.mjs";
import { run as runTroubleshootErrors } from "./troubleshoot-errors.mjs";

const inspect = await runInspectBrowser();
assert.equal(inspect.format, "zip");
assert.equal(inspect.isSafe, true);
assert.ok(inspect.entries.length > 0);

const audit = await runAuditBeforeExtract();
assert.equal(audit.isSafe, true);
assert.equal(audit.extracted.length, 2);

const normalize = await runNormalizeForDiffs();
assert.equal(normalize.isSuccessful, true);
assert.equal(typeof normalize.outputBytes, "number");

const limits = await runConfigureSafetyAndLimits();
assert.equal(limits.compatibleIsSafe, true);
assert.ok(limits.strictFailureCode);

const troubleshoot = await runTroubleshootErrors();
assert.ok(troubleshoot.code);

console.log("examples:run bytefold PASS");
