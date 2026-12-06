import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getLagosCalendarDate } from "../src/utils/voucher-numbering.js";

test("voucher dates and years follow the Africa/Lagos calendar boundary", () => {
  assert.deepEqual(
    getLagosCalendarDate(new Date("2026-12-31T22:59:59.999Z")),
    { year: 2026, createdDate: "2026-12-31" }
  );
  assert.deepEqual(
    getLagosCalendarDate(new Date("2026-12-31T23:00:00.000Z")),
    { year: 2027, createdDate: "2027-01-01" }
  );
});

test("migration guards integer casts and excludes malformed and UUID voucher IDs", async () => {
  const migration = await readFile(
    new URL("../prisma/migrations/20261202081000_add_voucher_sequences/migration.sql", import.meta.url),
    "utf8"
  );
  const pattern = migration.match(/regexp_match\("id", '([^']+)'\)/)?.[1];

  assert.ok(pattern, "migration must strictly match sequential voucher IDs");
  assert.ok(migration.includes("CASE WHEN parts IS NOT NULL THEN parts[1]::INTEGER END"));
  assert.ok(migration.includes("CASE WHEN parts IS NOT NULL THEN parts[2]::INTEGER END"));
  assert.ok(migration.includes('"year" BETWEEN 1 AND 9999'));
  assert.ok(migration.includes('"sequence" BETWEEN 1 AND 9999'));

  const idPattern = new RegExp(pattern);
  const parseVoucherId = id => {
    const match = id.match(idPattern);
    if (!match) return null;
    const year = Number(match[1]);
    const sequence = Number(match[2]);
    if (year < 1 || year > 9999 || sequence < 1 || sequence > 9999) return null;
    return { year, sequence };
  };
  const validIds = ["PV-2026-0001", "PV-2026-9999"];
  const invalidIds = [
    "PV-2026-0000",
    "PV-2026-1234-5678",
    "PV-2026-a1b2c3d4-e5f6",
    "PV-20x6-0001",
    "legacy-voucher"
  ];

  assert.deepEqual(validIds.map(parseVoucherId), [
    { year: 2026, sequence: 1 },
    { year: 2026, sequence: 9999 }
  ]);
  assert.ok(invalidIds.every(id => parseVoucherId(id) === null));
});
