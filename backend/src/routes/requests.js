import { Router } from "express";
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authenticate } from "../middleware/auth.js";

const prisma = new PrismaClient();
const router = Router();
const transactionOptions = { maxWait: 10000, timeout: 30000 };

const requestStatuses = ["Finance review", "Director review", "ED approval", "Approved", "Rejected", "Returned", "Paid"];
const amountSchema = z.string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must be a positive NGN amount with at most two decimal places")
  .refine(value => new Prisma.Decimal(value).greaterThan(0), "Amount must be greater than zero");
const createRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  department: z.string().trim().min(1).max(200),
  project: z.string().trim().min(1).max(200),
  fundId: z.string().trim().min(1).max(200).optional(),
  amount: amountSchema,
  currency: z.literal("NGN").default("NGN"),
  purpose: z.string().trim().min(1).max(5000)
}).strict();
const listQuerySchema = z.object({
  status: z.enum(requestStatuses).optional(),
  department: z.string().trim().min(1).max(200).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }).optional(),
}).strict().refine(
  query => !query.dateFrom || !query.dateTo || query.dateFrom <= query.dateTo,
  "dateFrom must not be after dateTo"
);
const reasonSchema = z.object({ reason: z.string().trim().min(1).max(2000) }).strict();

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

async function resolveDepartment(value, client = prisma) {
  const department = await client.department.findFirst({
    where: { OR: [{ id: value }, { name: value }] },
    select: { id: true, name: true }
  });
  if (!department) throw new HttpError(400, "Invalid department");
  return department;
}

async function resolveProject(value, departmentId, client = prisma) {
  let project = await client.project.findUnique({
    where: { id: value },
    select: { id: true, name: true }
  });
  if (!project) {
    project = await client.project.findUnique({
      where: { code: value },
      select: { id: true, name: true }
    });
  }
  if (!project) {
    const projectsByName = await client.project.findMany({
      where: { name: value },
      select: { id: true, name: true },
      take: 2
    });
    if (projectsByName.length !== 1) throw new HttpError(400, "Invalid or ambiguous project");
    project = projectsByName[0];
  }

  const matchingNames = await client.project.count({ where: { name: project.name } });
  if (matchingNames !== 1) throw new HttpError(400, "Project names must be unique to create a payment request");
  const assignment = await client.projectDepartment.findUnique({
    where: { projectId_departmentId: { projectId: project.id, departmentId } },
    select: { projectId: true }
  });
  if (!assignment) throw new HttpError(400, "Project is not assigned to this department");
  return project.name;
}

async function validateFund(fundId, client = prisma) {
  if (!fundId) return;
  const fund = await client.fund.findFirst({
    where: { OR: [{ id: fundId }, { name: fundId }] },
    select: { id: true }
  });
  if (!fund) throw new HttpError(400, "Invalid fund");
}

function serializeRequest(request) {
  return {
    id: request.id,
    title: request.title,
    requesterId: request.requesterId,
    employee: request.requester.name,
    department: request.department,
    dept: request.department,
    project: request.project,
    amount: request.amount.toString(),
    currency: "NGN",
    date: request.date,
    status: request.status,
    purpose: request.purpose,
    createdAt: request.createdAt
  };
}

const requestInclude = { requester: { select: { name: true } } };

router.get("/", authenticate, asyncRoute(async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid query parameters");

  const visibility = await visibilityFilter(req.user);
  const department = parsed.data.department
    ? await resolveDepartment(parsed.data.department)
    : null;
  const filters = [];
  if (parsed.data.status) filters.push({ status: parsed.data.status });
  if (department) filters.push({ department: department.name });
  if (parsed.data.dateFrom) filters.push({ date: { gte: parsed.data.dateFrom } });
  if (parsed.data.dateTo) filters.push({ date: { lte: parsed.data.dateTo } });

  const requests = await prisma.paymentRequest.findMany({
    where: { AND: [visibility, ...filters] },
    include: requestInclude,
    orderBy: { createdAt: "desc" }
  });
  res.json({ requests: requests.map(serializeRequest) });
}));

router.get("/:id", authenticate, asyncRoute(async (req, res) => {
  const visibility = await visibilityFilter(req.user);
  const request = await prisma.paymentRequest.findFirst({
    where: { AND: [{ id: req.params.id }, visibility] },
    include: requestInclude
  });
  if (!request) throw new HttpError(404, "Request not found");
  res.json({ request: serializeRequest(request) });
}));

router.post("/", authenticate, asyncRoute(async (req, res) => {
  assertRole(req.user, "Employee");
  const parsed = createRequestSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid request details");

  const department = await resolveDepartment(parsed.data.department);
  const assignment = await prisma.userDepartment.findUnique({
    where: { userId_departmentId: { userId: req.user.id, departmentId: department.id } }
  });
  if (!assignment) throw new HttpError(403, "Department is not assigned to this employee");

  const [project, , amount] = await Promise.all([
    resolveProject(parsed.data.project, department.id),
    validateFund(parsed.data.fundId),
    Promise.resolve(new Prisma.Decimal(parsed.data.amount))
  ]);
  const id = randomUUID();
  const result = await prisma.$transaction(async tx => {
    const request = await tx.paymentRequest.create({
      data: {
        id,
        title: parsed.data.title,
        requesterId: req.user.id,
        department: department.name,
        project,
        amount,
        date: new Date().toISOString().slice(0, 10),
        status: "Director review",
        purpose: parsed.data.purpose
      },
      include: requestInclude
    });
    await tx.auditLog.create({
      data: {
        action: "Payment request created",
        recordType: "PaymentRequest",
        recordId: request.id,
        previousValue: null,
        newValue: request.status,
        userId: req.user.id,
        role: req.user.role
      }
    });
    return request;
  }, transactionOptions);
  res.status(201).json({ request: serializeRequest(result) });
}));

async function transitionRequest(req, res, { fromStatus, toStatus, actorRole, action, reason }) {
  const result = await prisma.$transaction(async tx => {
    const existing = await tx.paymentRequest.findUnique({
      where: { id: req.params.id },
      include: requestInclude
    });
    if (!existing) throw new HttpError(404, "Request not found");
    if (existing.status !== fromStatus) throw new HttpError(409, "Invalid request status transition");

    if (actorRole === "Director") {
      const assignment = await tx.userDepartment.findUnique({
        where: {
          userId_departmentId: {
            userId: req.user.id,
            departmentId: (await resolveDepartment(existing.department, tx)).id
          }
        }
      });
      if (!assignment) throw new HttpError(403, "Forbidden");
    } else {
      assertRole(req.user, actorRole);
    }

    const updated = await tx.paymentRequest.updateMany({
      where: { id: existing.id, status: fromStatus },
      data: { status: toStatus },
    });
    if (updated.count !== 1) throw new HttpError(409, "Invalid request status transition");

    const request = await tx.paymentRequest.findUnique({
      where: { id: existing.id },
      include: requestInclude
    });
    await tx.auditLog.create({
      data: {
        action,
        recordType: "PaymentRequest",
        recordId: existing.id,
        previousValue: existing.status,
        newValue: toStatus,
        userId: req.user.id,
        role: req.user.role,
        reason: reason || null
      }
    });
    return request;
  }, transactionOptions);
  res.json({ request: serializeRequest(result) });
}

router.patch("/:id/verify", authenticate, asyncRoute(async (req, res) => {
  assertRole(req.user, "Director");
  await transitionRequest(req, res, {
    fromStatus: "Director review",
    toStatus: "ED approval",
    actorRole: "Director",
    action: "Payment request verified and forwarded"
  });
}));

router.patch("/:id/approve", authenticate, asyncRoute(async (req, res) => {
  assertRole(req.user, "Executive Director");
  await transitionRequest(req, res, {
    fromStatus: "ED approval",
    toStatus: "Approved",
    actorRole: "Executive Director",
    action: "Payment request approved"
  });
}));

router.patch("/:id/reject", authenticate, asyncRoute(async (req, res) => {
  if (!["Director", "Executive Director"].includes(req.user.role)) throw new HttpError(403, "Forbidden");
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "A rejection reason is required");

  const fromStatus = req.user.role === "Director" ? "Director review" : "ED approval";
  await transitionRequest(req, res, {
    fromStatus,
    toStatus: "Rejected",
    actorRole: req.user.role,
    action: "Payment request rejected",
    reason: parsed.data.reason
  });
}));

router.patch("/:id/return", authenticate, asyncRoute(async (req, res) => {
  if (!["Director", "Executive Director"].includes(req.user.role)) throw new HttpError(403, "Forbidden");
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "A return reason is required");

  const fromStatus = req.user.role === "Director" ? "Director review" : "ED approval";
  await transitionRequest(req, res, {
    fromStatus,
    toStatus: "Returned",
    actorRole: req.user.role,
    action: "Payment request returned",
    reason: parsed.data.reason
  });
}));

export function handleRequestError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  return next(error);
}

export default router;
