CREATE TABLE "VoucherSequence" (
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL,
    CONSTRAINT "VoucherSequence_pkey" PRIMARY KEY ("year"),
    CONSTRAINT "VoucherSequence_lastNumber_check" CHECK ("lastNumber" BETWEEN 1 AND 9999)
);

WITH matched_vouchers AS (
    SELECT regexp_match("id", '^PV-([0-9]{4})-([0-9]{4})$') AS parts
    FROM "PaymentVoucher"
),
parsed_vouchers AS (
    SELECT
        CASE WHEN parts IS NOT NULL THEN parts[1]::INTEGER END AS "year",
        CASE WHEN parts IS NOT NULL THEN parts[2]::INTEGER END AS "sequence"
    FROM matched_vouchers
)
INSERT INTO "VoucherSequence" ("year", "lastNumber")
SELECT "year", MAX("sequence")
FROM parsed_vouchers
WHERE "year" BETWEEN 1 AND 9999
  AND "sequence" BETWEEN 1 AND 9999
GROUP BY "year";
