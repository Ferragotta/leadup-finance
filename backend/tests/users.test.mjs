import "./test-env.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { signAccessToken } from "../src/utils/tokens.js";

const BASE = process.env.TEST_API_BASE;
const prisma = new PrismaClient();
const runId = randomUUID();
const users = {};
const departments = {};
const createdUserIds = [];

async function request(path, { token, method = "GET", body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

before(async () => {
  for (const [key, role] of Object.entries({
    executiveDirector: "Executive Director",
    director: "Director",
    employee: "Employee"
  })) {
    users[key] = await prisma.user.create({
      data: {
        name: `Task 12E ${key}`,
        email: `task-12e-${runId}-${key}@test.invalid`,
        passwordHash: "test-only",
        role
      }
    });
    users[key].token = signAccessToken(users[key]);
  }
  departments.first = await prisma.department.create({
    data: { name: `Task 12E First ${runId}` }
  });
  departments.second = await prisma.department.create({
    data: { name: `Task 12E Second ${runId}` }
  });
});

after(async () => {
  const actorIds = Object.values(users).map(user => user.id);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: { in: actorIds } }, { recordId: { in: createdUserIds } }] }
  });
  await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.paymentRequest.deleteMany({ where: { requesterId: { in: createdUserIds } } });
  await prisma.userDepartment.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: actorIds } } });
  await prisma.department.deleteMany({
    where: { id: { in: Object.values(departments).map(department => department.id) } }
  });
  await prisma.$disconnect();
});

test("user-management routes require an Executive Director", async () => {
  assert.equal((await request("/users")).status, 401);
  for (const user of [users.employee, users.director]) {
    assert.equal((await request("/users", { token: user.token })).status, 403);
    assert.equal((await request("/users", {
      token: user.token,
      method: "POST",
      body: {}
    })).status, 403);
    assert.equal((await request(`/users/${users.employee.id}`, {
      token: user.token,
      method: "PATCH",
      body: { active: false }
    })).status, 403);
  }
});

test("Executive Director lists users without authentication fields", async () => {
  const response = await request("/users", { token: users.executiveDirector.token });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.users.some(user => user.id === users.employee.id));
  for (const user of body.users) {
    assert.equal("passwordHash" in user, false);
    assert.equal("failedLoginAttempts" in user, false);
    assert.equal("lockedUntil" in user, false);
    assert.equal("refreshTokens" in user, false);
    assert.equal("temporaryPassword" in user, false);
  }
});

test("Executive Director loads department options without exposing unrelated fields", async () => {
  const response = await request("/users/departments", { token: users.executiveDirector.token });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.departments.some(department => department.id === departments.first.id));
  assert.ok(body.departments.every(department => Object.keys(department).sort().join(",") === "id,name"));
  assert.equal((await request("/users/departments", { token: users.director.token })).status, 403);
});

test("Executive Director creates users with supported roles, hashed passwords, departments and audit", async () => {
  for (const [role, departmentIds] of [
    ["Employee", [departments.first.id]],
    ["Director", [departments.first.id, departments.second.id]],
    ["Executive Director", []]
  ]) {
    const email = `new-${role.toLowerCase().replaceAll(" ", "-")}-${runId}@test.invalid`;
    const response = await request("/users", {
      token: users.executiveDirector.token,
      method: "POST",
      body: {
        name: ` Created ${role} `,
        email: ` ${email.toUpperCase()} `,
        role,
        departmentIds
      }
    });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.user.email, email);
    assert.equal(body.user.name, `Created ${role}`);
    assert.equal(body.user.role, role);
    assert.equal(body.user.active, true);
    assert.equal(body.user.mustChangePassword, true);
    assert.equal(body.user.departments.length, departmentIds.length);
    assert.equal("passwordHash" in body.user, false);
    assert.equal(typeof body.temporaryPassword, "string");
    assert.ok(body.temporaryPassword.length >= 32);

    createdUserIds.push(body.user.id);
    const stored = await prisma.user.findUnique({ where: { id: body.user.id } });
    assert.ok(await argon2.verify(stored.passwordHash, body.temporaryPassword));
    assert.notEqual(stored.passwordHash, body.temporaryPassword);
    const login = await request("/auth/login", {
      method: "POST",
      body: { email: body.user.email, password: body.temporaryPassword }
    });
    const loginBody = await login.json();
    assert.equal(login.status, 200);
    assert.equal(loginBody.user.mustChangePassword, true);
    assert.equal("passwordHash" in loginBody.user, false);
    const audit = await prisma.auditLog.findFirst({
      where: { recordType: "User", recordId: body.user.id, action: "User account created" }
    });
    assert.equal(audit.userId, users.executiveDirector.id);
    assert.equal(audit.role, "Executive Director");
    assert.equal(JSON.parse(audit.newValue).passwordHash, undefined);
    assert.equal(audit.newValue.includes(body.temporaryPassword), false);
  }
});

test("user creation validates fields, role assignments, departments and duplicate emails", async () => {
  const base = {
    name: "New Employee",
    email: `validation-${runId}@test.invalid`,
    role: "Employee",
    departmentIds: [departments.first.id]
  };
  for (const invalid of [
    { ...base, unexpected: true },
    { ...base, role: "Finance Manager" },
    { ...base, password: "caller-chosen-password" },
    { ...base, departmentIds: [] },
    { ...base, departmentIds: [randomUUID()] },
    { ...base, departmentIds: [departments.first.id, departments.first.id] }
  ]) {
    assert.equal((await request("/users", {
      token: users.executiveDirector.token,
      method: "POST",
      body: invalid
    })).status, 400);
  }

  const create = await request("/users", {
    token: users.executiveDirector.token,
    method: "POST",
    body: base
  });
  const created = await create.json();
  assert.equal(create.status, 201);
  createdUserIds.push(created.user.id);

  const duplicate = await request("/users", {
    token: users.executiveDirector.token,
    method: "POST",
    body: { ...base, email: base.email.toUpperCase() }
  });
  assert.equal(duplicate.status, 409);
});

test("deactivation revokes refresh sessions and records an audit event", async () => {
  const created = await request("/users", {
    token: users.executiveDirector.token,
    method: "POST",
    body: {
      name: "Deactivation Target",
      email: `deactivate-${runId}@test.invalid`,
      role: "Employee",
      departmentIds: [departments.first.id]
    }
  });
  const { user, temporaryPassword } = await created.json();
  createdUserIds.push(user.id);
  const refreshToken = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: `test-${runId}-${user.id}`,
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000)
    }
  });

  const response = await request(`/users/${user.id}/deactivate`, {
    token: users.executiveDirector.token,
    method: "PATCH",
    body: { reason: "Test deactivation" }
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.user.active, false);
  assert.equal("passwordHash" in body.user, false);
  const revoked = await prisma.refreshToken.findUnique({ where: { id: refreshToken.id } });
  assert.ok(revoked.revokedAt);
  const blockedLogin = await request("/auth/login", {
    method: "POST",
    body: { email: user.email, password: temporaryPassword }
  });
  assert.equal(blockedLogin.status, 401);
  const audit = await prisma.auditLog.findFirst({
    where: { recordType: "User", recordId: user.id, action: "User account deactivated" }
  });
  assert.equal(audit.userId, users.executiveDirector.id);
  assert.equal(audit.previousValue, "active");
  assert.equal(audit.newValue, "inactive");
  assert.equal(audit.reason, "Test deactivation");
});

test("user edits preserve identity and history, audit changes, and support activation", async () => {
  const created = await request("/users", {
    token: users.executiveDirector.token,
    method: "POST",
    body: {
      name: "Before Edit",
      email: `edit-${runId}@test.invalid`,
      role: "Employee",
      departmentIds: [departments.first.id]
    }
  });
  const { user } = await created.json();
  createdUserIds.push(user.id);
  const paymentRequest = await prisma.paymentRequest.create({
    data: {
      id: `TEST-USER-HISTORY-${runId}`,
      title: "History preservation test",
      requesterId: user.id,
      department: departments.first.name,
      project: "Test project",
      amount: "12.00",
      date: "2026-12-05",
      status: "Draft",
      purpose: "Verify edits preserve existing relations"
    }
  });

  const update = await request(`/users/${user.id}`, {
    token: users.executiveDirector.token,
    method: "PATCH",
    body: {
      name: "After Edit",
      role: "Director",
      departmentIds: [departments.first.id, departments.second.id]
    }
  });
  const updatedBody = await update.json();
  assert.equal(update.status, 200);
  assert.equal(updatedBody.user.id, user.id);
  assert.equal(updatedBody.user.name, "After Edit");
  assert.equal(updatedBody.user.role, "Director");
  assert.equal(updatedBody.user.departments.length, 2);
  assert.equal("passwordHash" in updatedBody.user, false);
  const storedRequest = await prisma.paymentRequest.findUnique({ where: { id: paymentRequest.id } });
  assert.equal(storedRequest.requesterId, user.id);

  for (const invalid of [
    { role: "Employee", departmentIds: [departments.first.id, departments.second.id] },
    { role: "Director", departmentIds: [] },
    { departmentIds: [randomUUID()] },
    {}
  ]) {
    assert.equal((await request(`/users/${user.id}`, {
      token: users.executiveDirector.token,
      method: "PATCH",
      body: invalid
    })).status, 400);
  }

  const refreshToken = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: `test-edit-${runId}-${user.id}`,
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000)
    }
  });
  const deactivate = await request(`/users/${user.id}`, {
    token: users.executiveDirector.token,
    method: "PATCH",
    body: { active: false }
  });
  const deactivatedBody = await deactivate.json();
  assert.equal(deactivate.status, 200);
  assert.equal(deactivatedBody.user.active, false);
  assert.ok((await prisma.refreshToken.findUnique({ where: { id: refreshToken.id } })).revokedAt);
  const activate = await request(`/users/${user.id}`, {
    token: users.executiveDirector.token,
    method: "PATCH",
    body: { active: true }
  });
  assert.equal(activate.status, 200);
  assert.equal((await activate.json()).user.active, true);

  const auditEvents = await prisma.auditLog.findMany({
    where: { recordType: "User", recordId: user.id },
    select: { action: true, userId: true, role: true }
  });
  assert.deepEqual(new Set(auditEvents.map(event => event.action)), new Set([
    "User account created",
    "User account updated",
    "User role changed",
    "User department assignments changed",
    "User account deactivated",
    "User account activated"
  ]));
  assert.ok(auditEvents.every(event => event.userId === users.executiveDirector.id && event.role === "Executive Director"));
});

test("Executive Director cannot deactivate the last active Executive Director", async () => {
  const response = await request(`/users/${users.executiveDirector.id}`, {
    token: users.executiveDirector.token,
    method: "PATCH",
    body: { active: false }
  });
  assert.equal(response.status, 409);
  assert.equal((await prisma.user.findUnique({ where: { id: users.executiveDirector.id } })).active, true);
});
