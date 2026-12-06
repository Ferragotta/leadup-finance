import { Router } from "express";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authenticate, authorize } from "../middleware/auth.js";
import { isOrganizationEmail } from "../utils/runtime-config.js";

const prisma = new PrismaClient();
const router = Router();
const transactionOptions = { maxWait: 10000, timeout: 30000 };

const roles = ["Employee", "Director", "Executive Director"];
const departmentIdsSchema = z.array(z.string().uuid()).max(100)
  .refine(ids => new Set(ids).size === ids.length, "Departments must be unique");
const createUserSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320),
  role: z.enum(roles),
  departmentIds: departmentIdsSchema
}).strict();
const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: z.enum(roles).optional(),
  departmentIds: departmentIdsSchema.optional(),
  active: z.boolean().optional()
}).strict().refine(value => Object.keys(value).length > 0, "At least one field is required");
const deactivateUserSchema = z.object({
  reason: z.string().trim().min(1).max(1000).optional()
}).strict();
const userIdSchema = z.string().uuid();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    departments: user.departments.map(({ department }) => ({
      id: department.id,
      name: department.name
    }))
  };
}

router.get("/departments", authenticate, authorize("Executive Director"), asyncRoute(async (req, res) => {
  const departments = await prisma.department.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" }
  });
  res.json({ departments });
}));

router.get("/", authenticate, authorize("Executive Director"), asyncRoute(async (req, res) => {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      mustChangePassword: true,
      createdAt: true,
      departments: { select: { department: { select: { id: true, name: true } } } }
    },
    orderBy: [{ name: "asc" }, { id: "asc" }]
  });
  res.json({ users: users.map(serializeUser) });
}));

router.post("/", authenticate, authorize("Executive Director"), asyncRoute(async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid user details");

  const { name, email, role, departmentIds } = parsed.data;
  const normalizedEmail = email.toLowerCase();
  if (!isOrganizationEmail(normalizedEmail)) throw new HttpError(400, "An organizational email address is required");
  if ((role === "Employee" && departmentIds.length !== 1)
    || (role === "Director" && departmentIds.length === 0)
    || (role === "Executive Director" && departmentIds.length !== 0)) {
    throw new HttpError(400, "Invalid department assignments for role");
  }

  const temporaryPassword = randomBytes(32).toString("base64url");
  const passwordHash = await argon2.hash(temporaryPassword, { type: argon2.argon2id });
  try {
    const user = await prisma.$transaction(async tx => {
      const existing = await tx.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: "insensitive" } },
        select: { id: true }
      });
      if (existing) throw new HttpError(409, "An account with this email already exists");

      const departments = await tx.department.findMany({
        where: { id: { in: departmentIds } },
        select: { id: true }
      });
      if (departments.length !== departmentIds.length) {
        throw new HttpError(400, "Invalid department assignment");
      }

      const created = await tx.user.create({
        data: {
          name,
          email: normalizedEmail,
          passwordHash,
          role,
          mustChangePassword: true,
          departments: {
            create: departmentIds.map(departmentId => ({ departmentId }))
          }
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          mustChangePassword: true,
          createdAt: true,
          departments: { select: { department: { select: { id: true, name: true } } } }
        }
      });
      await tx.auditLog.create({
        data: {
          action: "User account created",
          recordType: "User",
          recordId: created.id,
          previousValue: null,
          newValue: JSON.stringify({
            name: created.name,
            email: created.email,
            role: created.role,
            departmentIds
          }),
          userId: req.user.id,
          role: req.user.role
        }
      });
      return created;
    }, transactionOptions);
    res.status(201).json({ user: serializeUser(user), temporaryPassword });
  } catch (error) {
    if (error?.code === "P2002") throw new HttpError(409, "An account with this email already exists");
    throw error;
  }
}));

async function updateExistingUser(req, changes, reason = null) {
  if (!userIdSchema.safeParse(req.params.id).success) throw new HttpError(400, "Invalid user ID");

  try {
    return await prisma.$transaction(async tx => {
      const existing = await tx.user.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          mustChangePassword: true,
          createdAt: true,
          departments: { select: { department: { select: { id: true, name: true } } } }
        }
      });
      if (!existing) throw new HttpError(404, "User not found");

      const nextName = changes.name ?? existing.name;
      const nextRole = changes.role ?? existing.role;
      const nextActive = changes.active ?? existing.active;
      const previousDepartmentIds = existing.departments.map(({ department }) => department.id).sort();
      const nextDepartmentIds = changes.departmentIds
        ? [...changes.departmentIds].sort()
        : previousDepartmentIds;
      const assignmentChanged = JSON.stringify(previousDepartmentIds) !== JSON.stringify(nextDepartmentIds);
      const roleChanged = nextRole !== existing.role;
      const activeChanged = nextActive !== existing.active;
      const nameChanged = nextName !== existing.name;

      if ((roleChanged || changes.departmentIds !== undefined)
        && ((nextRole === "Employee" && nextDepartmentIds.length !== 1)
          || (nextRole === "Director" && nextDepartmentIds.length === 0)
          || (nextRole === "Executive Director" && nextDepartmentIds.length !== 0))) {
        throw new HttpError(400, "Invalid department assignments for role");
      }

      if (changes.departmentIds !== undefined) {
        const departments = await tx.department.findMany({
          where: { id: { in: changes.departmentIds } },
          select: { id: true }
        });
        if (departments.length !== changes.departmentIds.length) {
          throw new HttpError(400, "Invalid department assignment");
        }
      }

      if (existing.id === req.user.id
        && ((roleChanged && nextRole !== "Executive Director") || (activeChanged && !nextActive))) {
        throw new HttpError(409, "You cannot deactivate or change your own Executive Director role");
      }

      const losingLastExecutiveDirector = existing.role === "Executive Director"
        && existing.active
        && (nextRole !== "Executive Director" || !nextActive);
      if (losingLastExecutiveDirector) {
        const otherActiveExecutiveDirectors = await tx.user.count({
          where: {
            id: { not: existing.id },
            role: "Executive Director",
            active: true
          }
        });
        if (otherActiveExecutiveDirectors === 0) {
          throw new HttpError(409, "At least one active Executive Director must remain");
        }
      }

      const updated = await tx.user.update({
        where: { id: existing.id },
        data: {
          name: nextName,
          role: nextRole,
          active: nextActive,
          ...(assignmentChanged ? {
            departments: {
              deleteMany: {},
              create: changes.departmentIds.map(departmentId => ({ departmentId }))
            }
          } : {})
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          mustChangePassword: true,
          createdAt: true,
          departments: { select: { department: { select: { id: true, name: true } } } }
        }
      });

      if (activeChanged && !nextActive) {
        await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() }
        });
      }

      const auditEvents = [];
      if (nameChanged) {
        auditEvents.push({
          action: "User account updated",
          previousValue: JSON.stringify({ name: existing.name }),
          newValue: JSON.stringify({ name: nextName })
        });
      }
      if (roleChanged) {
        auditEvents.push({
          action: "User role changed",
          previousValue: existing.role,
          newValue: nextRole
        });
      }
      if (assignmentChanged) {
        auditEvents.push({
          action: "User department assignments changed",
          previousValue: JSON.stringify(previousDepartmentIds),
          newValue: JSON.stringify(nextDepartmentIds)
        });
      }
      if (activeChanged) {
        auditEvents.push({
          action: nextActive ? "User account activated" : "User account deactivated",
          previousValue: existing.active ? "active" : "inactive",
          newValue: nextActive ? "active" : "inactive"
        });
      }
      if (!auditEvents.length && (changes.name !== undefined || changes.role !== undefined || changes.departmentIds !== undefined || changes.active !== undefined)) {
        return updated;
      }

      await tx.auditLog.createMany({
        data: auditEvents.map(event => ({
          ...event,
          recordType: "User",
          recordId: existing.id,
          userId: req.user.id,
          role: req.user.role,
          reason
        }))
      });
      return updated;
    }, { ...transactionOptions, isolationLevel: "Serializable" });
  } catch (error) {
    if (error?.code === "P2034") throw new HttpError(409, "The account changed concurrently; reload and try again");
    if (error?.code === "P2002") throw new HttpError(409, "User update conflicts with an existing account");
    throw error;
  }
}

router.patch("/:id", authenticate, authorize("Executive Director"), asyncRoute(async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid user update");
  const user = await updateExistingUser(req, parsed.data);
  res.json({ user: serializeUser(user) });
}));

router.patch("/:id/deactivate", authenticate, authorize("Executive Director"), asyncRoute(async (req, res) => {
  const parsed = deactivateUserSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, "Invalid deactivation details");
  const user = await updateExistingUser(req, { active: false }, parsed.data.reason ?? null);
  res.json({ user: serializeUser(user) });
}));

export function handleUserError(error, req, res, next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  return next(error);
}

export default router;
