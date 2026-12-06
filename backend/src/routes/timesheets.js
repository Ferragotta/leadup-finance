import { Router } from "express";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";

const prisma = new PrismaClient();
const allowedRoles = ["Employee", "Director", "Executive Director"];
const statuses = ["DRAFT", "SUBMITTED", "ED_REVIEW", "RETURNED", "APPROVED"];
const transactionOptions = { maxWait: 10000, timeout: 30000 };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function withTransaction(client, callback) {
  return client.$transaction(callback, transactionOptions);
}

function isDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

const dateSchema = z.string().refine(isDateOnly, "A valid YYYY-MM-DD date is required");
const activitySchema = z.object({
  projectId: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(1000),
  minutesSpent: z.number().int().min(1).max(1440)
}).strict();
const activitiesSchema = z.array(activitySchema).superRefine((activities, context) => {
  const total = activities.reduce((sum, activity) => sum + activity.minutesSpent, 0);
  if (total > 1440) {
    context.addIssue({
      code: "custom",
      message: "Total daily activity time cannot exceed 1440 minutes"
    });
  }
});
const createSchema = z.object({
  workDate: dateSchema,
  departmentId: z.string().trim().min(1).max(200),
  activities: activitiesSchema.default([])
}).strict();
const editSchema = z.object({
  workDate: dateSchema,
  departmentId: z.string().trim().min(1).max(200),
  activities: activitiesSchema
}).strict();
const reasonSchema = z.object({
  reason: z.string().trim().min(1).max(2000)
}).strict();
const listSchema = z.object({
  cursor: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  status: z.enum(statuses).optional(),
  departmentId: z.string().trim().min(1).max(200).optional(),
  workDateFrom: dateSchema.optional(),
  workDateTo: dateSchema.optional()
}).strict().refine(
  query => !query.workDateFrom || !query.workDateTo || query.workDateFrom <= query.workDateTo,
  "workDateFrom must not be after workDateTo"
);
const emptyBodySchema = z.object({}).strict();

const includeTimesheet = {
  employee: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  directorReviewedBy: { select: { id: true, name: true } },
  edReviewedBy: { select: { id: true, name: true } },
  activities: {
    include: {
      projectLink: {
        include: { project: { select: { id: true, name: true, code: true } } }
      }
    },
    orderBy: { sortOrder: "asc" }
  }
};

function assertRole(user, role) {
  if (!user || !allowedRoles.includes(user.role) || user.role !== role) {
    throw new HttpError(403, "Forbidden");
  }
}

function assertTimesheetRole(user) {
  if (!user || !allowedRoles.includes(user.role)) throw new HttpError(403, "Forbidden");
}

function parseBody(schema, body, message) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

function parseQuery(req) {
  return parseBody(listSchema, req.query, "Invalid query parameters");
}

function dateValue(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function serializeTimesheet(timesheet) {
  return {
    id: timesheet.id,
    employee: timesheet.employee,
    employeeId: timesheet.employeeId,
    workDate: timesheet.workDate?.toISOString().slice(0, 10) ?? null,
    department: timesheet.department,
    status: timesheet.workflowStatus,
    submittedAt: timesheet.submittedAt,
    directorReview: timesheet.directorDecision || timesheet.directorReviewedAt || timesheet.directorReviewedBy
      ? {
          decision: timesheet.directorDecision,
          reviewedAt: timesheet.directorReviewedAt,
          reviewedBy: timesheet.directorReviewedBy
        }
      : null,
    edReview: timesheet.edDecision || timesheet.edReviewedAt || timesheet.edReviewedBy
      ? {
          decision: timesheet.edDecision,
          reviewedAt: timesheet.edReviewedAt,
          reviewedBy: timesheet.edReviewedBy
        }
      : null,
    currentReturnReason: timesheet.currentReturnReason,
    activities: timesheet.activities.map(activity => ({
      id: activity.id,
      project: activity.projectLink.project,
      description: activity.description,
      minutesSpent: activity.minutesSpent,
      sortOrder: activity.sortOrder
    })),
    createdAt: timesheet.createdAt,
    updatedAt: timesheet.updatedAt
  };
}

function makeDateFilter(query) {
  const workDate = {};
  if (query.workDateFrom) workDate.gte = dateValue(query.workDateFrom);
  if (query.workDateTo) workDate.lte = dateValue(query.workDateTo);
  return Object.keys(workDate).length ? { workDate } : {};
}

async function listPage(client, where, query) {
  if (query.cursor) {
    const cursorRecord = await client.timesheet.findFirst({
      where: { AND: [where, { id: query.cursor }] },
      select: { id: true }
    });
    if (!cursorRecord) throw new HttpError(400, "Invalid cursor");
  }

  const rows = await client.timesheet.findMany({
    where,
    include: includeTimesheet,
    orderBy: [{ workDate: "desc" }, { id: "desc" }],
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    take: query.limit + 1
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    timesheets: page.map(serializeTimesheet),
    nextCursor: hasMore ? page[page.length - 1].id : null
  };
}

async function assignedDepartmentIds(client, userId) {
  const assignments = await client.userDepartment.findMany({
    where: { userId },
    select: { departmentId: true }
  });
  return assignments.map(({ departmentId }) => departmentId);
}

async function assertEmployeeDepartment(client, userId, departmentId) {
  const department = await client.department.findUnique({
    where: { id: departmentId },
    select: { id: true }
  });
  if (!department) throw new HttpError(400, "Invalid department");
  const membership = await client.userDepartment.findUnique({
    where: { userId_departmentId: { userId, departmentId } },
    select: { userId: true }
  });
  if (!membership) throw new HttpError(403, "Department is not assigned to this employee");
}

async function assertProjectsAssigned(client, departmentId, activities) {
  if (activities.length === 0) return;
  const projectIds = [...new Set(activities.map(activity => activity.projectId))];
  const assignments = await client.projectDepartment.findMany({
    where: { departmentId, projectId: { in: projectIds } },
    select: { projectId: true }
  });
  const assignedIds = new Set(assignments.map(({ projectId }) => projectId));
  if (projectIds.some(projectId => !assignedIds.has(projectId))) {
    throw new HttpError(400, "Every activity project must be assigned to the selected department");
  }
}

async function insertActivities(client, timesheetId, departmentId, activities) {
  for (const [sortOrder, activity] of activities.entries()) {
    await client.timesheetActivity.create({
      data: {
        timesheetId,
        departmentId,
        projectId: activity.projectId,
        description: activity.description,
        minutesSpent: activity.minutesSpent,
        sortOrder
      }
    });
  }
}

async function lockEmployee(client, userId) {
  const rows = await client.$queryRaw`
    SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE
  `;
  if (rows.length !== 1) throw new HttpError(401, "Unauthorized");
}

async function lockTimesheet(client, timesheetId) {
  const rows = await client.$queryRaw`
    SELECT "id" FROM "Timesheet" WHERE "id" = ${timesheetId} FOR UPDATE
  `;
  return rows.length === 1;
}

async function writeDefaultAudit(tx, data) {
  return tx.auditLog.create({ data });
}

export function createTimesheetsRouter({
  client = prisma,
  writeAudit = writeDefaultAudit
} = {}) {
  const router = Router();

  router.post("/", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Employee");
    const data = parseBody(createSchema, req.body, "Invalid timesheet details");
    const workDate = dateValue(data.workDate);
    const timesheet = await withTransaction(client, async tx => {
      await lockEmployee(tx, req.user.id);
      await assertEmployeeDepartment(tx, req.user.id, data.departmentId);
      const duplicate = await tx.timesheet.findFirst({
        where: { employeeId: req.user.id, workDate },
        select: { id: true }
      });
      if (duplicate) throw new HttpError(409, "A timesheet already exists for this workday");
      await assertProjectsAssigned(tx, data.departmentId, data.activities);

      const created = await tx.timesheet.create({
        data: {
          employeeId: req.user.id,
          workDate,
          departmentId: data.departmentId,
          workflowStatus: "DRAFT"
        }
      });
      await insertActivities(tx, created.id, data.departmentId, data.activities);
      await writeAudit(tx, {
        action: "Timesheet draft saved",
        recordType: "Timesheet",
        recordId: created.id,
        previousValue: null,
        newValue: "DRAFT",
        userId: req.user.id,
        role: req.user.role
      });
      return tx.timesheet.findUnique({ where: { id: created.id }, include: includeTimesheet });
    });
    res.status(201).json({ timesheet: serializeTimesheet(timesheet) });
  }));

  router.get("/options", authenticate, asyncRoute(async (req, res) => {
    assertTimesheetRole(req.user);
    let departmentIds;
    if (req.user.role === "Executive Director") {
      departmentIds = undefined;
    } else {
      departmentIds = await assignedDepartmentIds(client, req.user.id);
    }

    const departments = await client.department.findMany({
      ...(departmentIds ? { where: { id: { in: departmentIds } } } : {}),
      select: {
        id: true,
        name: true,
        projectAssignments: {
          select: { project: { select: { id: true, name: true, code: true } } }
        }
      },
      orderBy: { name: "asc" }
    });
    res.json({
      departments: departments.map(department => ({
        id: department.id,
        name: department.name,
        projects: department.projectAssignments
          .map(({ project }) => project)
          .sort((left, right) => left.name.localeCompare(right.name))
      }))
    });
  }));

  router.get("/mine", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Employee");
    const query = parseQuery(req);
    if (query.departmentId) throw new HttpError(400, "departmentId is not supported on this endpoint");
    const where = {
      employeeId: req.user.id,
      ...makeDateFilter(query),
      ...(query.status ? { workflowStatus: query.status } : {})
    };
    res.json(await listPage(client, where, query));
  }));

  router.get("/director-queue", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Director");
    const query = parseQuery(req);
    if (query.status && query.status !== "SUBMITTED") {
      throw new HttpError(400, "Director queue only supports SUBMITTED timesheets");
    }
    const departmentIds = await assignedDepartmentIds(client, req.user.id);
    if (query.departmentId && !departmentIds.includes(query.departmentId)) {
      throw new HttpError(403, "Department is not assigned to this Director");
    }
    const where = {
      workflowStatus: "SUBMITTED",
      departmentId: query.departmentId ? query.departmentId : { in: departmentIds },
      ...makeDateFilter(query)
    };
    res.json(await listPage(client, where, query));
  }));

  router.get("/ed-queue", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Executive Director");
    const query = parseQuery(req);
    if (query.status && query.status !== "ED_REVIEW") {
      throw new HttpError(400, "Executive Director queue only supports ED_REVIEW timesheets");
    }
    if (query.departmentId) {
      const department = await client.department.findUnique({
        where: { id: query.departmentId },
        select: { id: true }
      });
      if (!department) throw new HttpError(400, "Invalid department");
    }
    const where = {
      workflowStatus: "ED_REVIEW",
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...makeDateFilter(query)
    };
    res.json(await listPage(client, where, query));
  }));

  router.get("/:id", authenticate, asyncRoute(async (req, res) => {
    assertTimesheetRole(req.user);
    const where = [{ id: req.params.id }];
    if (req.user.role === "Employee") where.push({ employeeId: req.user.id });
    if (req.user.role === "Director") {
      const departmentIds = await assignedDepartmentIds(client, req.user.id);
      where.push({ departmentId: { in: departmentIds } });
    }
    const timesheet = await client.timesheet.findFirst({
      where: { AND: where },
      include: includeTimesheet
    });
    if (!timesheet) throw new HttpError(404, "Timesheet not found");
    res.json({ timesheet: serializeTimesheet(timesheet) });
  }));

  router.put("/:id", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Employee");
    const data = parseBody(editSchema, req.body, "Invalid timesheet details");
    const workDate = dateValue(data.workDate);
    const timesheet = await withTransaction(client, async tx => {
      await lockEmployee(tx, req.user.id);
      const visible = await tx.timesheet.findFirst({
        where: { id: req.params.id, employeeId: req.user.id },
        select: { id: true }
      });
      if (!visible || !(await lockTimesheet(tx, req.params.id))) {
        throw new HttpError(404, "Timesheet not found");
      }
      const existing = await tx.timesheet.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new HttpError(404, "Timesheet not found");
      if (!["DRAFT", "RETURNED"].includes(existing.workflowStatus)) {
        throw new HttpError(409, existing.workflowStatus === "APPROVED"
          ? "Approved timesheets cannot be edited"
          : "Timesheet cannot be edited in its current state");
      }
      if ((existing.submittedAt || existing.workflowStatus === "RETURNED") && (
        existing.workDate?.getTime() !== workDate.getTime()
        || existing.departmentId !== data.departmentId
      )) {
        throw new HttpError(409, "Work date and department are immutable after first submission");
      }
      await assertEmployeeDepartment(tx, req.user.id, data.departmentId);
      const duplicate = await tx.timesheet.findFirst({
        where: {
          employeeId: req.user.id,
          workDate,
          id: { not: existing.id }
        },
        select: { id: true }
      });
      if (duplicate) throw new HttpError(409, "A timesheet already exists for this workday");
      await assertProjectsAssigned(tx, data.departmentId, data.activities);

      const updated = await tx.timesheet.updateMany({
        where: { id: existing.id, workflowStatus: existing.workflowStatus },
        data: {
          workDate,
          departmentId: data.departmentId
        }
      });
      if (updated.count !== 1) throw new HttpError(409, "Timesheet changed concurrently");
      await tx.timesheetActivity.deleteMany({ where: { timesheetId: existing.id } });
      await insertActivities(tx, existing.id, data.departmentId, data.activities);
      await writeAudit(tx, {
        action: "Timesheet draft updated",
        recordType: "Timesheet",
        recordId: existing.id,
        previousValue: existing.workflowStatus,
        newValue: existing.workflowStatus,
        userId: req.user.id,
        role: req.user.role
      });
      return tx.timesheet.findUnique({ where: { id: existing.id }, include: includeTimesheet });
    });
    res.json({ timesheet: serializeTimesheet(timesheet) });
  }));

  router.patch("/:id/submit", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Employee");
    parseBody(emptyBodySchema, req.body ?? {}, "Invalid submission");
    const timesheet = await withTransaction(client, async tx => {
      await lockEmployee(tx, req.user.id);
      const visible = await tx.timesheet.findFirst({
        where: { id: req.params.id, employeeId: req.user.id },
        select: { id: true }
      });
      if (!visible || !(await lockTimesheet(tx, req.params.id))) {
        throw new HttpError(404, "Timesheet not found");
      }
      const existing = await tx.timesheet.findUnique({
        where: { id: req.params.id },
        include: { activities: { select: { projectId: true, description: true, minutesSpent: true } } }
      });
      if (!existing) throw new HttpError(404, "Timesheet not found");
      if (!["DRAFT", "RETURNED"].includes(existing.workflowStatus)) {
        throw new HttpError(409, "Timesheet cannot be submitted in its current state");
      }
      if (!existing.workDate || !existing.departmentId) {
        throw new HttpError(409, "Timesheet is missing its work date or department");
      }
      if (!existing.activities.length) throw new HttpError(400, "At least one activity is required to submit");
      const totalMinutes = existing.activities.reduce((sum, activity) => sum + activity.minutesSpent, 0);
      if (existing.activities.some(activity =>
        !Number.isInteger(activity.minutesSpent)
        || activity.minutesSpent < 1
        || activity.minutesSpent > 1440
        || !activity.description.trim()
      ) || totalMinutes > 1440) {
        throw new HttpError(400, "Timesheet activities are invalid");
      }
      await assertEmployeeDepartment(tx, req.user.id, existing.departmentId);
      await assertProjectsAssigned(tx, existing.departmentId, existing.activities);
      const updated = await tx.timesheet.updateMany({
        where: { id: existing.id, workflowStatus: existing.workflowStatus },
        data: {
          workflowStatus: "SUBMITTED",
          submittedAt: new Date(),
          currentReturnReason: null
        }
      });
      if (updated.count !== 1) throw new HttpError(409, "Timesheet changed concurrently");
      await writeAudit(tx, {
        action: existing.workflowStatus === "RETURNED" ? "Timesheet resubmitted" : "Timesheet submitted",
        recordType: "Timesheet",
        recordId: existing.id,
        previousValue: existing.workflowStatus,
        newValue: "SUBMITTED",
        userId: req.user.id,
        role: req.user.role
      });
      return tx.timesheet.findUnique({ where: { id: existing.id }, include: includeTimesheet });
    });
    res.json({ timesheet: serializeTimesheet(timesheet) });
  }));

  async function directorTransition(req, action, reason) {
    const timesheet = await withTransaction(client, async tx => {
      if (!(await lockTimesheet(tx, req.params.id))) throw new HttpError(404, "Timesheet not found");
      const existing = await tx.timesheet.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new HttpError(404, "Timesheet not found");
      const departmentIds = await assignedDepartmentIds(tx, req.user.id);
      if (!existing.departmentId || !departmentIds.includes(existing.departmentId)) {
        throw new HttpError(404, "Timesheet not found");
      }
      if (existing.workflowStatus !== "SUBMITTED") {
        throw new HttpError(409, "Timesheet is not awaiting Director review");
      }
      const isReturn = action === "return";
      const nextStatus = isReturn ? "RETURNED" : "ED_REVIEW";
      const now = new Date();
      const updated = await tx.timesheet.updateMany({
        where: { id: existing.id, workflowStatus: "SUBMITTED" },
        data: {
          workflowStatus: nextStatus,
          directorDecision: isReturn ? "RETURNED" : "FORWARDED",
          directorReviewedAt: now,
          directorReviewedById: req.user.id,
          currentReturnReason: isReturn ? reason : null
        }
      });
      if (updated.count !== 1) throw new HttpError(409, "Timesheet changed concurrently");
      await writeAudit(tx, {
        action: isReturn ? "Timesheet returned by Director" : "Timesheet forwarded by Director",
        recordType: "Timesheet",
        recordId: existing.id,
        previousValue: "SUBMITTED",
        newValue: nextStatus,
        userId: req.user.id,
        role: req.user.role,
        reason: reason ?? null
      });
      return tx.timesheet.findUnique({ where: { id: existing.id }, include: includeTimesheet });
    });
    return serializeTimesheet(timesheet);
  }

  router.patch("/:id/director/forward", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Director");
    parseBody(emptyBodySchema, req.body ?? {}, "Invalid review action");
    res.json({ timesheet: await directorTransition(req, "forward") });
  }));

  router.patch("/:id/director/return", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Director");
    const { reason } = parseBody(reasonSchema, req.body, "A return reason is required");
    res.json({ timesheet: await directorTransition(req, "return", reason) });
  }));

  async function edTransition(req, action, reason) {
    const timesheet = await withTransaction(client, async tx => {
      if (!(await lockTimesheet(tx, req.params.id))) throw new HttpError(404, "Timesheet not found");
      const existing = await tx.timesheet.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new HttpError(404, "Timesheet not found");
      if (existing.workflowStatus !== "ED_REVIEW") {
        throw new HttpError(409, "Timesheet is not awaiting Executive Director review");
      }
      const isReturn = action === "return";
      const nextStatus = isReturn ? "RETURNED" : "APPROVED";
      const now = new Date();
      const updated = await tx.timesheet.updateMany({
        where: { id: existing.id, workflowStatus: "ED_REVIEW" },
        data: {
          workflowStatus: nextStatus,
          edDecision: isReturn ? "RETURNED" : "APPROVED",
          edReviewedAt: now,
          edReviewedById: req.user.id,
          currentReturnReason: isReturn ? reason : null
        }
      });
      if (updated.count !== 1) throw new HttpError(409, "Timesheet changed concurrently");
      await writeAudit(tx, {
        action: isReturn ? "Timesheet returned by Executive Director" : "Timesheet approved by Executive Director",
        recordType: "Timesheet",
        recordId: existing.id,
        previousValue: "ED_REVIEW",
        newValue: nextStatus,
        userId: req.user.id,
        role: req.user.role,
        reason: reason ?? null
      });
      return tx.timesheet.findUnique({ where: { id: existing.id }, include: includeTimesheet });
    });
    return serializeTimesheet(timesheet);
  }

  router.patch("/:id/ed/approve", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Executive Director");
    parseBody(emptyBodySchema, req.body ?? {}, "Invalid approval");
    res.json({ timesheet: await edTransition(req, "approve") });
  }));

  router.patch("/:id/ed/return", authenticate, asyncRoute(async (req, res) => {
    assertRole(req.user, "Executive Director");
    const { reason } = parseBody(reasonSchema, req.body, "A return reason is required");
    res.json({ timesheet: await edTransition(req, "return", reason) });
  }));

  return router;
}

const router = createTimesheetsRouter();

export function handleTimesheetError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (["P2002", "P2003", "P2034"].includes(error?.code)) {
    return res.status(409).json({ error: "Timesheet changed or conflicts with current data" });
  }
  return next(error);
}

export default router;
