import { Router } from "express";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { getLagosCalendarDate, reserveVoucherSequence } from "../utils/voucher-numbering.js";
import { getRuntimeConfig } from "../utils/runtime-config.js";

const prisma = new PrismaClient();
const router = Router();
const transactionOptions = { maxWait: 10000, timeout: 30000 };
const cashbookTypes = ["Receipt", "Payment"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const createVoucherSchema = z.object({
  requestId: z.string().trim().min(1).max(200)
}).strict();
const paymentSchema = z.object({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }),
  paymentMethod: z.string().trim().min(1).max(100),
  paymentRef: z.string().trim().min(1).max(200)
}).strict();

const voucherInclude = {
  fund: { select: { id: true, name: true } },
  request: {
    select: {
      id: true,
      title: true,
      requesterId: true,
      department: true,
      date: true,
      status: true,
      requester: { select: { name: true } }
    }
  }
};

async function visibilityFilter(user, client = prisma) {
  if (user.role === "Executive Director") return {};
  if (user.role === "Employee") return { request: { requesterId: user.id } };
  if (user.role === "Director") {
    const assignments = await client.userDepartment.findMany({
      where: { userId: user.id },
      select: { department: { select: { name: true } } }
    });
    return { request: { department: { in: assignments.map(({ department }) => department.name) } } };
  }
  throw new HttpError(403, "Forbidden");
}

function serializeVoucher(voucher) {
  return {
    id: voucher.id,
    requestId: voucher.requestId,
    payee: voucher.payee,
    description: voucher.description,
    department: voucher.department,
    fund: voucher.fund,
    project: voucher.project,
    approvedAmount: voucher.approvedAmount.toString(),
    approvalStatus: voucher.approvalStatus,
    paymentStatus: voucher.paymentStatus,
    paymentDate: voucher.paymentDate,
    paymentMethod: voucher.paymentMethod,
    paymentRef: voucher.paymentRef,
    createdDate: voucher.createdDate,
    createdAt: voucher.createdAt,
    request: {
      id: voucher.request.id,
      title: voucher.request.title,
      requesterId: voucher.request.requesterId,
      employee: voucher.request.requester.name,
      department: voucher.request.department,
      date: voucher.request.date,
      status: voucher.request.status
    }
  };
}

router.get("/", authenticate, asyncRoute(async (req, res) => {
  const visibility = await visibilityFilter(req.user);
  const vouchers = await prisma.paymentVoucher.findMany({
    where: visibility,
    include: voucherInclude,
    orderBy: { createdAt: "desc" }
  });
  res.json({
    vouchers: vouchers.map(serializeVoucher),
    paymentConfirmationEnabled: getRuntimeConfig().paymentConfirmationEnabled
  });
}));

router.get("/:id", authenticate, asyncRoute(async (req, res) => {
  const visibility = await visibilityFilter(req.user);
  const voucher = await prisma.paymentVoucher.findFirst({
    where: { AND: [{ id: req.params.id }, visibility] },
    include: voucherInclude
  });
  if (!voucher) throw new HttpError(404, "Voucher not found");
  res.json({ voucher: serializeVoucher(voucher) });
}));

router.post("/", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");
  const parsed = createVoucherSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid voucher details");

  let voucher;
  try {
    voucher = await prisma.$transaction(async tx => {
      const request = await tx.paymentRequest.findUnique({
        where: { id: parsed.data.requestId },
        include: { requester: { select: { name: true } } }
      });
      if (!request) throw new HttpError(404, "Payment request not found");
      if (request.status !== "Approved") throw new HttpError(409, "Payment request is not finally approved");

      const existing = await tx.paymentVoucher.findUnique({ where: { requestId: request.id }, select: { id: true } });
      if (existing) throw new HttpError(409, "A voucher already exists for this request");
      if (!request.project) throw new HttpError(409, "A project-linked fund is required to generate a voucher");

      const projects = await tx.project.findMany({
        where: { name: request.project },
        select: { fundId: true },
        take: 2
      });
      if (projects.length !== 1) {
        throw new HttpError(409, "The request project must resolve to exactly one project with a linked fund");
      }

      const approvedAmount = new Prisma.Decimal(request.amount.toString());
      const { year, createdDate } = getLagosCalendarDate(new Date());
      const sequence = await reserveVoucherSequence(tx, year);
      if (sequence === null) throw new HttpError(409, "The annual voucher number limit has been reached");
      const id = `PV-${year}-${String(sequence).padStart(4, "0")}`;
      const created = await tx.paymentVoucher.create({
        data: {
          id,
          requestId: request.id,
          payee: request.requester.name,
          description: request.purpose,
          department: request.department,
          fundId: projects[0].fundId,
          project: request.project,
          approvedAmount,
          approvalStatus: "Approved",
          paymentStatus: "Pending",
          createdDate
        },
        include: voucherInclude
      });
      await tx.auditLog.create({
        data: {
          action: "Payment voucher generated",
          recordType: "PaymentVoucher",
          recordId: created.id,
          previousValue: null,
          newValue: JSON.stringify({
            requestId: request.id,
            approvedAmount: approvedAmount.toString(),
            paymentStatus: created.paymentStatus
          }),
          userId: req.user.id,
          role: req.user.role
        }
      });
      return created;
    }, transactionOptions);
  } catch (error) {
    if (error?.code === "P2002") {
      const existing = await prisma.paymentVoucher.findUnique({
        where: { requestId: parsed.data.requestId },
        select: { id: true }
      });
      if (existing) throw new HttpError(409, "A voucher already exists for this request");
    }
    throw error;
  }

  res.status(201).json({ voucher: serializeVoucher(voucher) });
}));

router.post("/:id/payment", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");
  if (!getRuntimeConfig().paymentConfirmationEnabled) {
    throw new HttpError(503, "Payment confirmation is not enabled");
  }
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid payment confirmation details");

  try {
    const result = await prisma.$transaction(async tx => {
      const voucherIdentity = await tx.paymentVoucher.findUnique({
        where: { id: req.params.id },
        select: { id: true, fundId: true }
      });
      if (!voucherIdentity) throw new HttpError(404, "Voucher not found");

      await tx.$queryRaw`SELECT "id" FROM "Fund" WHERE "id" = ${voucherIdentity.fundId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "PaymentVoucher" WHERE "id" = ${req.params.id} FOR UPDATE`;

      const voucher = await tx.paymentVoucher.findUnique({
        where: { id: req.params.id },
        include: voucherInclude
      });
      if (!voucher) throw new HttpError(404, "Voucher not found");
      if (voucher.approvalStatus !== "Approved" || voucher.request.status !== "Approved") {
        throw new HttpError(409, "Only finally approved vouchers can be paid");
      }
      if (voucher.paymentStatus !== "Pending") {
        throw new HttpError(409, "Voucher has already been paid");
      }

      const fund = await tx.fund.findUnique({
        where: { id: voucher.fundId },
        select: { id: true, name: true, openingBalance: true }
      });
      const invalidTransactions = await tx.cashbookTransaction.count({
        where: {
          fundId: voucher.fundId,
          OR: [
            { NOT: { type: { in: cashbookTypes } } },
            { amount: { lte: 0 } }
          ]
        }
      });
      if (fund.openingBalance.lessThan(0) || invalidTransactions) {
        throw new HttpError(409, "Fund balance cannot be verified until existing transactions are reconciled");
      }

      const totals = await tx.cashbookTransaction.groupBy({
        by: ["type"],
        where: { fundId: voucher.fundId, type: { in: cashbookTypes } },
        _sum: { amount: true }
      });
      const received = totals.find(item => item.type === "Receipt")?._sum.amount || new Prisma.Decimal(0);
      const paid = totals.find(item => item.type === "Payment")?._sum.amount || new Prisma.Decimal(0);
      const availableBalance = new Prisma.Decimal(fund.openingBalance.toString()).plus(received).minus(paid);
      if (availableBalance.lessThan(voucher.approvedAmount)) {
        throw new HttpError(409, "Insufficient available fund balance");
      }

      const transaction = await tx.cashbookTransaction.create({
        data: {
          id: randomUUID(),
          date: parsed.data.paymentDate,
          reference: voucher.id,
          type: "Payment",
          description: voucher.description,
          fundId: voucher.fundId,
          department: voucher.department,
          amount: voucher.approvedAmount,
          method: parsed.data.paymentMethod,
          externalRef: parsed.data.paymentRef,
          recordedById: req.user.id,
          recordedDate: getLagosCalendarDate(new Date()).createdDate,
          voucherId: voucher.id
        },
        include: { fund: { select: { id: true, name: true } } }
      });
      const updatedVoucherCount = await tx.paymentVoucher.updateMany({
        where: { id: voucher.id, paymentStatus: "Pending" },
        data: {
          paymentStatus: "Paid",
          paymentDate: parsed.data.paymentDate,
          paymentMethod: parsed.data.paymentMethod,
          paymentRef: parsed.data.paymentRef
        }
      });
      if (updatedVoucherCount.count !== 1) throw new HttpError(409, "Voucher has already been paid");

      const updatedRequestCount = await tx.paymentRequest.updateMany({
        where: { id: voucher.requestId, status: "Approved" },
        data: { status: "Paid" }
      });
      if (updatedRequestCount.count !== 1) throw new HttpError(409, "Payment request is no longer approved");

      await tx.auditLog.createMany({
        data: [
          {
            action: "Voucher payment confirmed",
            recordType: "PaymentVoucher",
            recordId: voucher.id,
            previousValue: "Pending",
            newValue: JSON.stringify({
              paymentDate: parsed.data.paymentDate,
              paymentMethod: parsed.data.paymentMethod,
              paymentRef: parsed.data.paymentRef,
              amount: voucher.approvedAmount.toString(),
              cashbookTransactionId: transaction.id
            }),
            userId: req.user.id,
            role: req.user.role
          },
          {
            action: "Payment request marked paid",
            recordType: "PaymentRequest",
            recordId: voucher.requestId,
            previousValue: "Approved",
            newValue: "Paid",
            userId: req.user.id,
            role: req.user.role
          }
        ]
      });
      const updatedVoucher = await tx.paymentVoucher.findUnique({
        where: { id: voucher.id },
        include: voucherInclude
      });
      return { voucher: updatedVoucher, transaction };
    }, transactionOptions);

    res.json({
      voucher: serializeVoucher(result.voucher),
      transaction: {
        id: result.transaction.id,
        date: result.transaction.date,
        reference: result.transaction.reference,
        type: result.transaction.type,
        description: result.transaction.description,
        fund: result.transaction.fund,
        department: result.transaction.department,
        amount: result.transaction.amount.toString(),
        method: result.transaction.method,
        externalRef: result.transaction.externalRef,
        recordedDate: result.transaction.recordedDate
      }
    });
  } catch (error) {
    if (error?.code === "P2002") throw new HttpError(409, "This payment reference or voucher has already been recorded");
    throw error;
  }
}));

export function handleVoucherError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  return next(error);
}

export default router;
