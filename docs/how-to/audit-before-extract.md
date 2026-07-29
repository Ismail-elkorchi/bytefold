# How-to: audit before reading entry content

## Goal
Gate archive reads behind `audit()` + `assertSafe()` so unsafe inputs fail
before content handling.

## Prerequisites
- Node `>=24`
- `npm install`
- `npm run build`

## Copy/paste
```sh
node examples/audit-before-extract.mjs
```

Equivalent API pattern:

```ts
import { openArchive } from "@ismail-elkorchi/bytefold";

const reader = await openArchive(bytes, { safetyProfile: "untrusted" });
try {
  const report = await reader.audit();
  if (!report.isSafe) throw new Error("Audit failed");
  await reader.assertSafe();
} finally {
  await reader.close();
}
```

## Expected output or shape
- Example output reports `"isSafe": true`.
- Entry metadata/content is processed only after safety checks pass.

## Common failure modes
- `entries()` or extraction starts before `audit()` and `assertSafe()`.
- The reader uses `safetyProfile: "compatible"` for hostile input where
  `safetyProfile: "untrusted"` should be the baseline.
- Callers check only `report.isSafe` and ignore the issue details needed for policy
  decisions.

## Related reference
- [Reader and writer options](../reference/options.md)
- [Error codes](../reference/errors.md)
- [SPEC.md](../../SPEC.md)
