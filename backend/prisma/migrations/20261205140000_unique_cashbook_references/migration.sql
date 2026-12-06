DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "CashbookTransaction"
        WHERE "externalRef" IS NOT NULL
        GROUP BY "externalRef"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate cashbook external references must be reconciled before applying this migration';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM "CashbookTransaction"
        WHERE "voucherId" IS NOT NULL
        GROUP BY "voucherId"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate voucher cashbook transactions must be reconciled before applying this migration';
    END IF;
END $$;

CREATE UNIQUE INDEX "CashbookTransaction_externalRef_key"
    ON "CashbookTransaction"("externalRef");

CREATE UNIQUE INDEX "CashbookTransaction_voucherId_key"
    ON "CashbookTransaction"("voucherId");
