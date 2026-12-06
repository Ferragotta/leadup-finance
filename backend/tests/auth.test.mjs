import "./test-env.mjs";
import { test, before, after } from "node:test";
import assert from "node:assert";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { randomUUID } from "node:crypto";
import { generateRefreshToken, hashToken } from "../src/utils/tokens.js";

const BASE = process.env.TEST_API_BASE;
const prisma = new PrismaClient();
const testRunId = randomUUID();
const testEmail = `auth-test-${testRunId}@test.invalid`;
const inactiveEmail = `auth-inactive-${testRunId}@test.invalid`;
const forcedChangeEmail = `auth-password-change-${testRunId}@test.invalid`;
const forcedChangePassword = "Initial-Forced-Password-123!";
const replacementPassword = "Replacement-Password-456!";
const assignedDepartmentName = `Auth Test Assigned ${testRunId}`;
const unassignedDepartmentName = `Auth Test Unassigned ${testRunId}`;
let assignedDepartment;
let testUserIds = [];

before(async () => {
  const hash = await argon2.hash("TestPass123!", { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: { name: "Auth Test User", email: testEmail, passwordHash: hash, role: "Director", active: true }
  });
  testUserIds.push(user.id);
  assignedDepartment = await prisma.department.create({ data: { name: assignedDepartmentName } });
  await prisma.department.create({ data: { name: unassignedDepartmentName } });
  await prisma.userDepartment.create({ data: { userId: user.id, departmentId: assignedDepartment.id } });
  const inactiveHash = await argon2.hash("TestPass123!", { type: argon2.argon2id });
  const inactiveUser = await prisma.user.create({
    data: { name: "Inactive Auth Test User", email: inactiveEmail, passwordHash: inactiveHash, role: "Employee", active: false }
  });
  testUserIds.push(inactiveUser.id);
  const forcedChangeHash = await argon2.hash(forcedChangePassword, { type: argon2.argon2id });
  const forcedChangeUser = await prisma.user.create({
    data: {
      name: "Forced Password Change User",
      email: forcedChangeEmail,
      passwordHash: forcedChangeHash,
      role: "Executive Director",
      mustChangePassword: true
    }
  });
  testUserIds.push(forcedChangeUser.id);
});

after(async () => {
  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: { in: testUserIds } }, { recordId: { in: testUserIds } }] }
  });
  await prisma.refreshToken.deleteMany({ where: { userId: { in: testUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: testUserIds } } });
  await prisma.department.deleteMany({ where: { name: { in: [assignedDepartmentName, unassignedDepartmentName] } } });
  await prisma.$disconnect();
});

async function login(email, password) {
  return fetch(`${BASE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
}

test("missing credentials -> 400", async () => {
  const r = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
  assert.equal(r.status, 400);
});

test("invalid password -> 401", async () => {
  const r = await login(testEmail, "wrong");
  assert.equal(r.status, 401);
});

test("valid login -> 200 + accessToken + cookie", async () => {
  const r = await login(testEmail, "TestPass123!");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.accessToken);
  assert.match(r.headers.get("set-cookie"), /HttpOnly/);
  assert.match(r.headers.get("set-cookie"), /SameSite=Lax/i);
});

test("health checks the database and CORS permits only configured local frontend origins", async () => {
  const health = await fetch(`${BASE}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok", service: "leadup-finance-backend" });

  for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
    const response = await fetch(`${BASE}/health`, { headers: { Origin: origin } });
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  }
  const denied = await fetch(`${BASE}/health`, { headers: { Origin: "https://untrusted.example" } });
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("inactive account -> 401", async () => {
  const r = await login(inactiveEmail, "TestPass123!");
  assert.equal(r.status, 401);
});

test("missing access token -> 401 on /auth/me", async () => {
  const r = await fetch(`${BASE}/auth/me`);
  assert.equal(r.status, 401);
});

test("invalid access token -> 401", async () => {
  const r = await fetch(`${BASE}/auth/me`, { headers: { Authorization: "Bearer invalid.token.here" } });
  assert.equal(r.status, 401);
});

test("/auth/me returns only a Director's assigned departments", async () => {
  const r = await login(testEmail, "TestPass123!");
  const j = await r.json();
  const me = await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${j.accessToken}` } });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.role, "Director");
  assert.deepEqual(body.user.departments, [{ id: assignedDepartment.id, name: assignedDepartmentName }]);
});

test("refresh rotation succeeds", async () => {
  const r = await login(testEmail, "TestPass123!");
  const cookie = r.headers.get("set-cookie");
  const rr = await fetch(`${BASE}/auth/refresh`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(rr.status, 200);
});

test("logout revokes token", async () => {
  const r = await login(testEmail, "TestPass123!");
  const cookie = r.headers.get("set-cookie");
  const lo = await fetch(`${BASE}/auth/logout`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(lo.status, 200);
  const rr = await fetch(`${BASE}/auth/refresh`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(rr.status, 401);
});

test("mandatory password change blocks protected access and refresh sessions", async () => {
  const response = await login(forcedChangeEmail, forcedChangePassword);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.user.mustChangePassword, true);
  assert.match(response.headers.get("set-cookie"), /refreshToken=;/);

  const protectedResponse = await fetch(`${BASE}/users`, {
    headers: { Authorization: `Bearer ${body.accessToken}` }
  });
  assert.equal(protectedResponse.status, 403);
  assert.equal((await protectedResponse.json()).code, "PASSWORD_CHANGE_REQUIRED");

  const refreshToken = generateRefreshToken();
  const session = await prisma.refreshToken.create({
    data: {
      userId: testUserIds[2],
      tokenHash: hashToken(refreshToken),
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000)
    }
  });
  const refreshResponse = await fetch(`${BASE}/auth/refresh`, {
    method: "POST",
    headers: { Cookie: `refreshToken=${refreshToken}` }
  });
  assert.equal(refreshResponse.status, 403);
  assert.equal((await refreshResponse.json()).code, "PASSWORD_CHANGE_REQUIRED");
  assert.ok((await prisma.refreshToken.findUnique({ where: { id: session.id } })).revokedAt);
});

test("mandatory password change validates credentials, updates Argon2id hash and audits", async () => {
  const response = await login(forcedChangeEmail, forcedChangePassword);
  const { accessToken } = await response.json();
  const change = async body => fetch(`${BASE}/auth/change-password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  assert.equal((await change({ currentPassword: "wrong", newPassword: replacementPassword })).status, 401);
  assert.equal((await change({ currentPassword: forcedChangePassword, newPassword: "short" })).status, 400);
  const successfulChange = await change({
    currentPassword: forcedChangePassword,
    newPassword: replacementPassword
  });
  assert.equal(successfulChange.status, 200);
  const result = await successfulChange.json();
  assert.equal(result.user.mustChangePassword, false);
  assert.ok(result.accessToken);
  assert.match(successfulChange.headers.get("set-cookie"), /HttpOnly/i);

  const storedUser = await prisma.user.findUnique({ where: { email: forcedChangeEmail } });
  assert.equal(storedUser.mustChangePassword, false);
  assert.ok(await argon2.verify(storedUser.passwordHash, replacementPassword));
  assert.equal(await argon2.verify(storedUser.passwordHash, forcedChangePassword), false);
  const protectedResponse = await fetch(`${BASE}/users`, {
    headers: { Authorization: `Bearer ${result.accessToken}` }
  });
  assert.equal(protectedResponse.status, 200);

  const audit = await prisma.auditLog.findFirst({
    where: {
      recordType: "User",
      recordId: testUserIds[2],
      action: "User password changed"
    }
  });
  assert.ok(audit);
  assert.equal(JSON.parse(audit.previousValue).mustChangePassword, true);
  assert.equal(JSON.parse(audit.newValue).mustChangePassword, false);
});
