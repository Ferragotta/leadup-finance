import { Router } from "express";
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { getRuntimeConfig } from "../utils/runtime-config.js";

const prisma = new PrismaClient();
const router = Router();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function assertRole(user, role) {
  if (user.role !== role) throw new HttpError(403, "Forbidden");
}

async function visibilityFilter(user, client = prisma) {
  if (user.role === "Executive Director") return {};
  if (user.role === "Employee") return { requesterId: user.id };
  if (user.role === "Director") {
    const assignments = await client.userDepartment.findMany({
      where: { userId: user.id },
      select: { department: { select: { name: true } } }
    });
    return { department: { in: assignments.map(({ department }) => department.name) } };
  }
  throw new HttpError(403, "Forbidden");
}

async function getAssignedDepartmentNames(user, client = prisma) {
  if (user.role === "Executive Director") return null;
  if (user.role === "Employee") return [];
  if (user.role === "Director") {
    const assignments = await client.userDepartment.findMany({
      where: { userId: user.id },
      select: { department: { select: { name: true } } }
    });
    return assignments.map(({ department }) => department.name);
  }
  return [];
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

const reportQuerySchema = z.object({
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  fundId: z.string().trim().min(1).max(200).optional(),
  department: z.string().trim().min(1).max(200).optional(),
}).strict().refine(
  query => !query.dateFrom || !query.dateTo || query.dateFrom <= query.dateTo,
  "dateFrom must not be after dateTo"
);

const approvalActivityQuerySchema = z.object({
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  recordType: z.string().trim().min(1).max(100).optional(),
  action: z.string().trim().min(1).max(100).optional(),
}).strict().refine(
  query => !query.dateFrom || !query.dateTo || query.dateFrom <= query.dateTo,
  "dateFrom must not be after dateTo"
);

function makeDateFilter(query, field = "date") {
  const filter = {};
  if (query.dateFrom) filter.gte = query.dateFrom;
  if (query.dateTo) filter.lte = query.dateTo;
  return Object.keys(filter).length ? { [field]: filter } : {};
}

function serializeAmount(amount) {
  return "₦" + new Prisma.Decimal(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return d.toLocaleDateString("en-GB");
}

function formatDateTime(dateTime) {
  if (!dateTime) return "—";
  const d = new Date(dateTime);
  return d.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

router.get("/cashbook", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");
  if (!getRuntimeConfig().paymentConfirmationEnabled) throw new HttpError(503, "Cashbook is not enabled");

  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const funds = await prisma.fund.findMany({
    where: parsed.data.fundId ? { id: parsed.data.fundId } : {},
    include: {
      transactions: {
        where: makeDateFilter(parsed.data, "date"),
        orderBy: [{ date: "asc" }, { createdAt: "asc" }]
      }
    },
    orderBy: { name: "asc" }
  });

  const monthlyData = new Map();

  for (const fund of funds) {
    for (const tx of fund.transactions) {
      const monthKey = tx.date.slice(0, 7);
      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, new Map());
      }
      const fundData = monthlyData.get(monthKey);
      if (!fundData.has(fund.id)) {
        fundData.set(fund.id, {
          fundId: fund.id,
          fundName: fund.name,
          openingBalance: fund.openingBalance,
          income: new Prisma.Decimal(0),
          expenditure: new Prisma.Decimal(0),
          transactions: []
        });
      }
      const monthFund = fundData.get(fund.id);
      if (tx.type === "Receipt") {
        monthFund.income = monthFund.income.plus(tx.amount);
      } else if (tx.type === "Payment") {
        monthFund.expenditure = monthFund.expenditure.plus(tx.amount);
      }
      monthFund.transactions.push({
        date: tx.date,
        reference: tx.reference,
        type: tx.type,
        description: tx.description,
        amount: tx.amount.toString(),
        method: tx.method,
        externalRef: tx.externalRef
      });
    }
  }

  const result = Array.from(monthlyData.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, fundMap]) => {
      const fundsArray = Array.from(fundMap.values()).map(f => ({
        ...f,
        openingBalance: f.openingBalance.toString(),
        income: f.income.toString(),
        expenditure: f.expenditure.toString(),
        closingBalance: f.openingBalance.plus(f.income).minus(f.expenditure).toString()
      }));
      const totalIncome = fundsArray.reduce((sum, f) => sum.plus(new Prisma.Decimal(f.income)), new Prisma.Decimal(0));
      const totalExpenditure = fundsArray.reduce((sum, f) => sum.plus(new Prisma.Decimal(f.expenditure)), new Prisma.Decimal(0));
      const totalOpening = fundsArray.reduce((sum, f) => sum.plus(new Prisma.Decimal(f.openingBalance)), new Prisma.Decimal(0));
      return {
        month,
        funds: fundsArray,
        totals: {
          openingBalance: totalOpening.toString(),
          income: totalIncome.toString(),
          expenditure: totalExpenditure.toString(),
          closingBalance: totalOpening.plus(totalIncome).minus(totalExpenditure).toString()
        }
      };
    });

  res.json({ report: "Monthly Cashbook", data: result, filters: parsed.data });
}));

router.get("/income-expenditure", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");
  if (!getRuntimeConfig().paymentConfirmationEnabled) throw new HttpError(503, "Cashbook is not enabled");

  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const funds = await prisma.fund.findMany({
    where: parsed.data.fundId ? { id: parsed.data.fundId } : {},
    include: {
      transactions: {
        where: makeDateFilter(parsed.data, "date"),
        orderBy: [{ date: "asc" }, { createdAt: "asc" }]
      }
    },
    orderBy: { name: "asc" }
  });

  let totalIncome = new Prisma.Decimal(0);
  let totalExpenditure = new Prisma.Decimal(0);

  const byFund = funds.map(fund => {
    const income = fund.transactions
      .filter(t => t.type === "Receipt")
      .reduce((sum, t) => sum.plus(t.amount), new Prisma.Decimal(0));
    const expenditure = fund.transactions
      .filter(t => t.type === "Payment")
      .reduce((sum, t) => sum.plus(t.amount), new Prisma.Decimal(0));
    totalIncome = totalIncome.plus(income);
    totalExpenditure = totalExpenditure.plus(expenditure);
    return {
      fundId: fund.id,
      fundName: fund.name,
      openingBalance: fund.openingBalance.toString(),
      income: income.toString(),
      expenditure: expenditure.toString(),
      net: income.minus(expenditure).toString(),
      closingBalance: fund.openingBalance.plus(income).minus(expenditure).toString(),
      transactions: fund.transactions.map(t => ({
        date: t.date,
        reference: t.reference,
        type: t.type,
        description: t.description,
        amount: t.amount.toString(),
        method: t.method,
        externalRef: t.externalRef
      }))
    };
  });

  res.json({
    report: "Income & Expenditure",
    data: {
      byFund,
      totals: {
        income: totalIncome.toString(),
        expenditure: totalExpenditure.toString(),
        net: totalIncome.minus(totalExpenditure).toString()
      }
    },
    filters: parsed.data
  });
}));

router.get("/department-spending", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");
  if (!getRuntimeConfig().paymentConfirmationEnabled) throw new HttpError(503, "Cashbook is not enabled");

  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const funds = await prisma.fund.findMany({
    include: {
      transactions: {
        where: {
          ...makeDateFilter(parsed.data, "date"),
          type: "Payment",
          ...(parsed.data.department ? { department: parsed.data.department } : {})
        },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }]
      }
    }
  });

  const deptMap = new Map();
  let grandTotal = new Prisma.Decimal(0);

  for (const fund of funds) {
    for (const tx of fund.transactions) {
      const dept = tx.department || "Unassigned";
      if (!deptMap.has(dept)) {
        deptMap.set(dept, { department: dept, total: new Prisma.Decimal(0), transactions: [] });
      }
      const deptData = deptMap.get(dept);
      deptData.total = deptData.total.plus(tx.amount);
      grandTotal = grandTotal.plus(tx.amount);
      deptData.transactions.push({
        date: tx.date,
        reference: tx.reference,
        fund: fund.name,
        description: tx.description,
        amount: tx.amount.toString(),
        method: tx.method,
        externalRef: tx.externalRef,
        voucherId: tx.voucherId
      });
    }
  }

  const result = Array.from(deptMap.values())
    .sort((a, b) => b.total.minus(a.total).toNumber())
    .map(d => ({
      ...d,
      total: d.total.toString()
    }));

  res.json({
    report: "Department Spending",
    data: {
      byDepartment: result,
      grandTotal: grandTotal.toString()
    },
    filters: parsed.data
  });
}));

router.get("/project-financial", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");

  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const dateFilter = makeDateFilter(parsed.data, "createdAt");

  const requests = await prisma.paymentRequest.findMany({
    where: {
      ...dateFilter,
      ...(parsed.data.department ? { department: parsed.data.department } : {}),
      status: { in: ["Approved", "Paid"] }
    },
    select: {
      id: true,
      title: true,
      department: true,
      project: true,
      amount: true,
      status: true,
      date: true,
      createdAt: true
    },
    orderBy: { createdAt: "desc" }
  });

  const vouchers = await prisma.paymentVoucher.findMany({
    where: {
      ...dateFilter,
      ...(parsed.data.department ? { department: parsed.data.department } : {}),
      approvalStatus: "Approved"
    },
    include: {
      request: { select: { id: true, title: true, department: true, project: true, amount: true } }
    },
    orderBy: { createdAt: "desc" }
  });

  const transactions = await prisma.cashbookTransaction.findMany({
    where: {
      ...makeDateFilter(parsed.data, "date"),
      type: "Payment",
      voucherId: { not: null },
      ...(parsed.data.department ? { department: parsed.data.department } : {})
    },
    include: {
      voucher: { select: { id: true, project: true, department: true } }
    },
    orderBy: { date: "asc" }
  });

  const projectMap = new Map();

  for (const req of requests) {
    const key = req.project || "Unassigned";
    if (!projectMap.has(key)) {
      projectMap.set(key, { project: key, approved: new Prisma.Decimal(0), vouchered: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), requests: [], vouchers: [], payments: [] });
    }
    const p = projectMap.get(key);
    p.approved = p.approved.plus(req.amount);
    p.requests.push({
      id: req.id,
      title: req.title,
      department: req.department,
      amount: req.amount.toString(),
      status: req.status,
      date: req.date
    });
  }

  for (const v of vouchers) {
    const key = v.project || "Unassigned";
    if (!projectMap.has(key)) {
      projectMap.set(key, { project: key, approved: new Prisma.Decimal(0), vouchered: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), requests: [], vouchers: [], payments: [] });
    }
    const p = projectMap.get(key);
    p.vouchered = p.vouchered.plus(v.approvedAmount);
    p.vouchers.push({
      id: v.id,
      requestId: v.requestId,
      payee: v.payee,
      description: v.description,
      department: v.department,
      approvedAmount: v.approvedAmount.toString(),
      paymentStatus: v.paymentStatus,
      paymentDate: v.paymentDate,
      createdDate: v.createdDate
    });
  }

  for (const tx of transactions) {
    const key = tx.voucher?.project || "Unassigned";
    if (!projectMap.has(key)) {
      projectMap.set(key, { project: key, approved: new Prisma.Decimal(0), vouchered: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), requests: [], vouchers: [], payments: [] });
    }
    const p = projectMap.get(key);
    p.paid = p.paid.plus(tx.amount);
    p.payments.push({
      date: tx.date,
      reference: tx.reference,
      voucherId: tx.voucherId,
      description: tx.description,
      amount: tx.amount.toString(),
      method: tx.method,
      externalRef: tx.externalRef
    });
  }

  const result = Array.from(projectMap.values())
    .sort((a, b) => b.approved.minus(a.approved).toNumber())
    .map(p => ({
      project: p.project,
      approvedAmount: p.approved.toString(),
      voucheredAmount: p.vouchered.toString(),
      paidAmount: p.paid.toString(),
      outstanding: p.vouchered.minus(p.paid).toString(),
      requests: p.requests,
      vouchers: p.vouchers,
      payments: p.payments
    }));

  res.json({ report: "Project Financial Report", data: result, filters: parsed.data });
}));

router.get("/voucher-register", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");

  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const dateFilter = makeDateFilter(parsed.data, "createdAt");

  const vouchers = await prisma.paymentVoucher.findMany({
    where: {
      ...dateFilter,
      ...(parsed.data.department ? { department: parsed.data.department } : {}),
      ...(parsed.data.fundId ? { fundId: parsed.data.fundId } : {})
    },
    include: {
      request: { select: { id: true, title: true, requesterId: true, department: true, date: true } },
      fund: { select: { id: true, name: true } }
    },
    orderBy: { createdAt: "desc" }
  });

  const result = vouchers.map(v => ({
    voucherNumber: v.id,
    requestId: v.requestId,
    requestTitle: v.request.title,
    payee: v.payee,
    description: v.description,
    department: v.department,
    fund: v.fund.name,
    project: v.project,
    approvedAmount: v.approvedAmount.toString(),
    approvalStatus: v.approvalStatus,
    paymentStatus: v.paymentStatus,
    paymentDate: v.paymentDate,
    paymentMethod: v.paymentMethod,
    paymentRef: v.paymentRef,
    createdDate: v.createdDate,
    createdAt: v.createdAt.toISOString()
  }));

  res.json({ report: "Payment Voucher Register", data: result, filters: parsed.data });
}));

router.get("/approval-activity", authenticate, asyncRoute(async (req, res) => {
  if (req.user.role !== "Executive Director") throw new HttpError(403, "Forbidden");

  const parsed = approvalActivityQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const dateFilter = makeDateFilter(parsed.data, "timestamp");

  const where = {
    ...dateFilter,
    ...(parsed.data.recordType ? { recordType: parsed.data.recordType } : {}),
    ...(parsed.data.action ? { action: { contains: parsed.data.action, mode: "insensitive" } } : {}),
    action: { contains: "approval", mode: "insensitive" }
  };

  const logs = await prisma.auditLog.findMany({
    where,
    include: { user: { select: { name: true, email: true, role: true } } },
    orderBy: { timestamp: "desc" },
    take: 500
  });

  const result = logs.map(log => ({
    id: log.id,
    action: log.action,
    recordType: log.recordType,
    recordId: log.recordId,
    actor: log.user?.name || "System",
    actorEmail: log.user?.email || "—",
    actorRole: log.user?.role || "—",
    timestamp: log.timestamp.toISOString(),
    reason: log.reason,
    previousValue: log.previousValue,
    newValue: log.newValue
  }));

  res.json({ report: "Approval Activity", data: result, filters: parsed.data });
}));

export function handleReportError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  return next(error);
}

export default router;