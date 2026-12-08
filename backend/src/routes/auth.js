import { Router } from "express";
import { z } from "zod";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { authenticate } from "../middleware/auth.js";
import { generateRefreshToken, hashToken, signAccessToken, REFRESH_TTL_MS } from "../utils/tokens.js";
import { getRuntimeConfig, isOrganizationEmail } from "../utils/runtime-config.js";

const prisma = new PrismaClient();
const router = Router();
const transactionOptions = { maxWait: 10000, timeout: 30000 };

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const loginSchema = z.object({ email: z.string().trim().email().max(320), password: z.string().min(1) }).strict();
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12).max(128).refine(value => /\S/.test(value))
}).strict();

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(200)
}).strict();

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const refreshCookieOptions = () => ({ ...getRuntimeConfig().cookieOptions, maxAge: REFRESH_TTL_MS, path: "/auth" });

function serializeAuthUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    mustChangePassword: user.mustChangePassword,
    departments: (user.departments || []).map(({ department }) => ({
      id: department.id,
      name: department.name
    }))
  };
}

router.post("/login", asyncRoute(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid credentials" });
  const email = parsed.data.email.toLowerCase();
  const { password } = parsed.data;
  const runtimeConfig = getRuntimeConfig();
  if (!isOrganizationEmail(email, runtimeConfig.allowedEmailDomains)) return res.status(401).json({ error: "Invalid credentials" });
  const user = await prisma.user.findUnique({ where: { email }, include: { departments: { include: { department: true } } } });
  if (!user || !user.active) return res.status(401).json({ error: "Invalid credentials" });
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return res.status(423).json({ error: "Account locked" });
  }
  const ok = await argon2.verify(user.passwordHash, password);
  if (!ok) {
    const attempts = user.failedLoginAttempts + 1;
    const lock = attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000) : null;
    await prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: attempts, lockedUntil: lock } });
    return res.status(401).json({ error: "Invalid credentials" });
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });

  const accessToken = signAccessToken(user);
  if (user.mustChangePassword) {
    res.clearCookie("refreshToken", { ...runtimeConfig.cookieOptions, path: "/auth" });
    res.json({ accessToken, user: serializeAuthUser(user) });
    return;
  }

  const refreshToken = generateRefreshToken();
  const familyId = randomUUID();
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hashToken(refreshToken), familyId, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) }
  });
  res.cookie("refreshToken", refreshToken, refreshCookieOptions());
  res.json({ accessToken, user: serializeAuthUser(user) });
}));

router.post("/refresh", asyncRoute(async (req, res) => {
  const token = req.cookies?.refreshToken;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  const hash = hashToken(token);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hash } });
  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    if (stored) {
      await prisma.refreshToken.updateMany({ where: { familyId: stored.familyId }, data: { revokedAt: new Date() } });
    }
    return res.status(401).json({ error: "Unauthorized" });
  }
  const user = await prisma.user.findUnique({ where: { id: stored.userId }, include: { departments: { include: { department: true } } } });
  if (!user || !user.active) return res.status(401).json({ error: "Unauthorized" });
  if (user.mustChangePassword) {
    await prisma.refreshToken.updateMany({
      where: { familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    res.clearCookie("refreshToken", { ...getRuntimeConfig().cookieOptions, path: "/auth" });
    return res.status(403).json({
      error: "Password change required",
      code: "PASSWORD_CHANGE_REQUIRED"
    });
  }

  const newToken = generateRefreshToken();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
      await tx.refreshToken.create({
        data: { userId: user.id, tokenHash: hashToken(newToken), familyId: stored.familyId, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) }
      });
    }, transactionOptions);
  } catch {
    return res.status(500).json({ error: "Internal error" });
  }
  const accessToken = signAccessToken(user);
  res.cookie("refreshToken", newToken, refreshCookieOptions());
  res.json({ accessToken, user: serializeAuthUser(user) });
}));

router.post("/logout", asyncRoute(async (req, res) => {
  const token = req.cookies?.refreshToken;
  if (token) {
    const hash = hashToken(token);
    await prisma.refreshToken.updateMany({ where: { tokenHash: hash }, data: { revokedAt: new Date() } });
  }
  res.clearCookie("refreshToken", { ...getRuntimeConfig().cookieOptions, path: "/auth" });
  res.json({ ok: true });
}));

router.post("/change-password", authenticate, asyncRoute(async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid password change details" });

  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${req.user.id} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: req.user.id },
      include: { departments: { include: { department: true } } }
    });
    if (!user || !user.active) return { status: 401, error: "Unauthorized" };

    const currentPasswordMatches = await argon2.verify(user.passwordHash, parsed.data.currentPassword);
    if (!currentPasswordMatches) return { status: 401, error: "Current password is incorrect" };
    if (await argon2.verify(user.passwordHash, parsed.data.newPassword)) {
      return { status: 400, error: "New password must differ from the current password" };
    }

    const passwordHash = await argon2.hash(parsed.data.newPassword, { type: argon2.argon2id });
    const updatedUser = await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        failedLoginAttempts: 0,
        lockedUntil: null
      },
      include: { departments: { include: { department: true } } }
    });
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });

    const refreshToken = generateRefreshToken();
    const familyId = randomUUID();
    await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS)
      }
    });
    await tx.auditLog.create({
      data: {
        action: "User password changed",
        recordType: "User",
        recordId: user.id,
        previousValue: JSON.stringify({ mustChangePassword: user.mustChangePassword }),
        newValue: JSON.stringify({ mustChangePassword: false }),
        userId: user.id,
        role: user.role
      }
    });
    return { user: updatedUser, refreshToken };
  }, transactionOptions);

  if (result.error) return res.status(result.status).json({ error: result.error });
  const accessToken = signAccessToken(result.user);
  res.cookie("refreshToken", result.refreshToken, refreshCookieOptions());
  res.json({
    accessToken,
    user: serializeAuthUser(result.user)
  });
}));

router.patch("/profile", authenticate, asyncRoute(async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid profile data" });

  const user = await prisma.$transaction(async tx => {
    const existing = await tx.user.findUnique({
      where: { id: req.user.id },
      include: { departments: { include: { department: true } } }
    });
    if (!existing || !existing.active) throw new HttpError(401, "Unauthorized");

    const updated = await tx.user.update({
      where: { id: req.user.id },
      data: { name: parsed.data.name },
      include: { departments: { include: { department: true } } }
    });

    await tx.auditLog.create({
      data: {
        action: "User profile updated",
        recordType: "User",
        recordId: existing.id,
        previousValue: JSON.stringify({ name: existing.name }),
        newValue: JSON.stringify({ name: parsed.data.name }),
        userId: req.user.id,
        role: req.user.role
      }
    });

    return updated;
  }, transactionOptions);

  res.json({ user: serializeAuthUser(user) });
}));

router.get("/me", asyncRoute(async (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    include: { departments: { include: { department: true } } }
  });
  if (!user || !user.active) return res.status(401).json({ error: "Unauthorized" });
  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      active: user.active,
      departments: user.departments.map(d => ({ id: d.department.id, name: d.department.name }))
    }
  });
}));

export default router;