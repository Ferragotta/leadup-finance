import { Router } from "express";
import { Prisma, PrismaClient } from "@prisma/client";
import { authenticate } from "../middleware/auth.js";
import { getRuntimeConfig } from "../utils/runtime-config.js";

const prisma = new PrismaClient();
const router = Router();
const ledgerTypes = ["Receipt", "Payment"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.get("/", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") {
    throw new HttpError(403, "Forbidden");
  }
  if (!getRuntimeConfig().paymentConfirmationEnabled) {
    throw new HttpError(503, "Cashbook is not enabled");
  }

  const funds = await prisma.fund.findMany({
    include: { transactions: { orderBy: [{ date: "desc" }, { createdAt: "desc" }] } },
    orderBy: { name: "asc" }
  });
  const invalidLedger = funds.some(fund =>
    fund.openingBalance.lessThan(0)
    || fund.transactions.some(transaction =>
      !ledgerTypes.includes(transaction.type) || transaction.amount.lessThanOrEqualTo(0)
    )
    || fund.openingBalance
      .plus(fund.transactions.filter(transaction => transaction.type === "Receipt")
        .reduce((sum, transaction) => sum.plus(transaction.amount), new Prisma.Decimal(0)))
      .minus(fund.transactions.filter(transaction => transaction.type === "Payment")
        .reduce((sum, transaction) => sum.plus(transaction.amount), new Prisma.Decimal(0)))
      .lessThan(0)
  );
  if (invalidLedger) {
    throw new HttpError(409, "Cashbook balances cannot be verified until existing transactions are reconciled");
  }

  let openingBalance = new Prisma.Decimal(0);
  let totalReceived = new Prisma.Decimal(0);
  let totalPaid = new Prisma.Decimal(0);
  const serializedFunds = funds.map(fund => {
    const received = fund.transactions
      .filter(transaction => transaction.type === "Receipt")
      .reduce((sum, transaction) => sum.plus(transaction.amount), new Prisma.Decimal(0));
    const paid = fund.transactions
      .filter(transaction => transaction.type === "Payment")
      .reduce((sum, transaction) => sum.plus(transaction.amount), new Prisma.Decimal(0));
    const opening = fund.openingBalance;
    openingBalance = openingBalance.plus(opening);
    totalReceived = totalReceived.plus(received);
    totalPaid = totalPaid.plus(paid);
    return {
      id: fund.id,
      name: fund.name,
      openingBalance: fund.openingBalance.toString(),
      totalReceived: received.toFixed(2),
      totalPaid: paid.toFixed(2),
      closingBalance: opening.plus(received).minus(paid).toFixed(2)
    };
  });

  const transactions = funds.flatMap(fund => fund.transactions.map(transaction => ({
    id: transaction.id,
    date: transaction.date,
    reference: transaction.reference,
    type: transaction.type,
    description: transaction.description,
    fund: { id: fund.id, name: fund.name },
    department: transaction.department,
    amount: transaction.amount.toString(),
    method: transaction.method,
    externalRef: transaction.externalRef,
    recordedDate: transaction.recordedDate
  }))).sort((left, right) => right.date.localeCompare(left.date) || right.id.localeCompare(left.id));

  res.json({
    funds: serializedFunds,
    totals: {
      openingBalance: openingBalance.toFixed(2),
      totalReceived: totalReceived.toFixed(2),
      totalPaid: totalPaid.toFixed(2),
      closingBalance: openingBalance.plus(totalReceived).minus(totalPaid).toFixed(2)
    },
    transactions
  });
}));

export function handleCashbookError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  return next(error);
}

export default router;
