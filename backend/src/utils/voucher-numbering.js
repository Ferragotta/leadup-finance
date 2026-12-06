const lagosDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Lagos",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function getLagosCalendarDate(date) {
  const parts = Object.fromEntries(
    lagosDateFormatter.formatToParts(date).map(({ type, value }) => [type, value])
  );
  return {
    year: Number(parts.year),
    createdDate: `${parts.year}-${parts.month}-${parts.day}`
  };
}

export async function reserveVoucherSequence(transaction, year) {
  const rows = await transaction.$queryRaw`
    INSERT INTO "VoucherSequence" ("year", "lastNumber")
    VALUES (${year}, 1)
    ON CONFLICT ("year") DO UPDATE
    SET "lastNumber" = "VoucherSequence"."lastNumber" + 1
    WHERE "VoucherSequence"."lastNumber" < 9999
    RETURNING "lastNumber"
  `;
  return rows[0]?.lastNumber ?? null;
}
