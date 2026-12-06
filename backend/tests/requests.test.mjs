import "./test-env.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { signAccessToken } from "../src/utils/tokens.js";

const BASE = process.env.TEST_API_BASE;
const prisma = new PrismaClient();
const runId = randomUUID();
const users = {};
const departments = {};
const createdRequestIds = [];
let project;
let fund;
let unassignedProject;
let unassignedFund;

async function createRequest(token, overrides = {}) {
  const response = await fetch(`${BASE}/requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Test payment request",
      department: departments.assigned.id,
      project: project.code,
      fundId: fund.id,
      amount: "1250.50",
      currency: "NGN",
      purpose: "Isolated API integration test",
      ...overrides
    })
  });
  const body = await response.json();
  if (response.ok && body.request?.id) createdRequestIds.push(body.request.id);
  return { response, body };
}

async function patchRequest(token, id, action, body = {}) {
  return fetch(`${BASE}/requests/${id}/${action}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

before(async () => {
  const roleUsers = {
    employee: "Employee",
    otherEmployee: "Employee",
    director: "Director",
    unassignedDirector: "Director",
    executiveDirector: "Executive Director"
  };
  for (const [key, role] of Object.entries(roleUsers)) {
    users[key] = await prisma.user.create({
      data: {
        name: `Task 12C ${key}`,
        email: `task-12c-${runId}-${key}@test.invalid`,
        passwordHash: "test-only",
        role
      }
    });
  }
  departments.assigned = await prisma.department.create({ data: { name: `Task 12C Assigned ${runId}` } });
  departments.other = await prisma.department.create({ data: { name: `Task 12C Other ${runId}` } });
  fund = await prisma.fund.create({
    data: { name: `Task 12C Fund ${runId}`, openingBalance: "10000.00" }
  });
  project = await prisma.project.create({
    data: { name: `Task 12C Project ${runId}`, code: `T12C-${runId}`, fundId: fund.id }
  });
  unassignedFund = await prisma.fund.create({
    data: { name: `Task 12C Unassigned Fund ${runId}`, openingBalance: "5000.00" }
  });
  unassignedProject = await prisma.project.create({
    data: { name: `Task 12C Unassigned Project ${runId}`, code: `T12CU-${runId}`, fundId: unassignedFund.id }
  });
  await prisma.projectDepartment.createMany({
    data: [
      { projectId: project.id, departmentId: departments.assigned.id },
      { projectId: project.id, departmentId: departments.other.id }
    ]
  });

  await prisma.userDepartment.createMany({
    data: [
      { userId: users.employee.id, departmentId: departments.assigned.id },
      { userId: users.otherEmployee.id, departmentId: departments.other.id },
      { userId: users.director.id, departmentId: departments.assigned.id },
      { userId: users.unassignedDirector.id, departmentId: departments.other.id }
    ]
  });
  for (const [key, user] of Object.entries(users)) {
    users[key].token = signAccessToken(user);
  }
});

after(async () => {
  const userIds = Object.values(users).map(user => user.id);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: { in: userIds } }, { recordId: { in: createdRequestIds } }] }
  });
  await prisma.paymentRequest.deleteMany({ where: { id: { in: createdRequestIds } } });
  await prisma.userDepartment.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (project) await prisma.projectDepartment.deleteMany({ where: { projectId: project.id } });
  if (unassignedProject) await prisma.projectDepartment.deleteMany({ where: { projectId: unassignedProject.id } });
  if (unassignedProject) await prisma.project.deleteMany({ where: { id: unassignedProject.id } });
  if (unassignedFund) await prisma.fund.deleteMany({ where: { id: unassignedFund.id } });
  if (project) await prisma.project.deleteMany({ where: { id: project.id } });
  if (fund) await prisma.fund.deleteMany({ where: { id: fund.id } });
  await prisma.department.deleteMany({ where: { id: { in: Object.values(departments).map(department => department.id) } } });
  await prisma.$disconnect();
});

test("Employee can create a request with an NGN decimal and creation audit", async () => {
  const { response, body } = await createRequest(users.employee.token);
  assert.equal(response.status, 201);
  assert.equal(body.request.requesterId, users.employee.id);
  assert.equal(body.request.amount, "1250.5");
  assert.equal(body.request.currency, "NGN");
  assert.equal(body.request.status, "Director review");
  const audit = await prisma.auditLog.findFirst({ where: { recordId: body.request.id } });
  assert.equal(audit.action, "Payment request created");
  assert.equal(audit.userId, users.employee.id);
  assert.equal(audit.previousValue, null);
  assert.equal(audit.newValue, "Director review");
});

test("Employee can view only their own requests and cannot approve", async () => {
  const first = await createRequest(users.employee.token);
  const second = await createRequest(users.otherEmployee.token, { department: departments.other.id });
  const list = await fetch(`${BASE}/requests`, { headers: { Authorization: `Bearer ${users.employee.token}` } });
  const body = await list.json();
  assert.equal(list.status, 200);
  assert.ok(body.requests.some(request => request.id === first.body.request.id));
  assert.ok(!body.requests.some(request => request.id === second.body.request.id));
  assert.equal((await fetch(`${BASE}/requests/${second.body.request.id}`, {
    headers: { Authorization: `Bearer ${users.employee.token}` }
  })).status, 404);
  assert.equal((await patchRequest(users.employee.token, first.body.request.id, "approve")).status, 403);
  assert.equal((await patchRequest(users.employee.token, first.body.request.id, "verify")).status, 403);
  assert.equal((await patchRequest(users.employee.token, first.body.request.id, "reject", { reason: "Not authorised" })).status, 403);
});

test("Director verifies assigned requests and cannot access unassigned departments or approve finally", async () => {
  const own = await createRequest(users.employee.token);
  const other = await createRequest(users.otherEmployee.token, { department: departments.other.id });

  const list = await fetch(`${BASE}/requests`, { headers: { Authorization: `Bearer ${users.director.token}` } });
  const body = await list.json();
  assert.equal(list.status, 200);
  assert.ok(body.requests.some(request => request.id === own.body.request.id));
  assert.ok(!body.requests.some(request => request.id === other.body.request.id));
  assert.equal((await fetch(`${BASE}/requests/${other.body.request.id}`, {
    headers: { Authorization: `Bearer ${users.director.token}` }
  })).status, 404);
  assert.equal((await patchRequest(users.director.token, other.body.request.id, "verify")).status, 403);

  const verify = await patchRequest(users.director.token, own.body.request.id, "verify");
  assert.equal(verify.status, 200);
  assert.equal((await patchRequest(users.director.token, own.body.request.id, "approve")).status, 403);
  const audit = await prisma.auditLog.findFirst({
    where: { recordId: own.body.request.id, action: "Payment request verified and forwarded" }
  });
  assert.equal(audit.previousValue, "Director review");
  assert.equal(audit.newValue, "ED approval");
  assert.equal(audit.userId, users.director.id);
});

test("Executive Director approves and invalid status transitions are rejected", async () => {
  const created = await createRequest(users.employee.token);
  const organisationalList = await fetch(`${BASE}/requests`, {
    headers: { Authorization: `Bearer ${users.executiveDirector.token}` }
  });
  const allRequests = await organisationalList.json();
  assert.equal(organisationalList.status, 200);
  assert.ok(allRequests.requests.some(request => request.id === created.body.request.id));
  assert.ok(allRequests.requests.some(request => request.requesterId === users.otherEmployee.id));
  assert.equal((await patchRequest(users.executiveDirector.token, created.body.request.id, "approve")).status, 409);

  assert.equal((await patchRequest(users.director.token, created.body.request.id, "verify")).status, 200);
  assert.equal((await patchRequest(users.director.token, created.body.request.id, "verify")).status, 409);
  const approved = await patchRequest(users.executiveDirector.token, created.body.request.id, "approve");
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).request.status, "Approved");
  const audit = await prisma.auditLog.findFirst({
    where: { recordId: created.body.request.id, action: "Payment request approved" }
  });
  assert.equal(audit.previousValue, "ED approval");
  assert.equal(audit.newValue, "Approved");
  assert.equal(audit.userId, users.executiveDirector.id);
});

test("Return and rejection require reasons and are audited when supplied", async () => {
  const rejected = await createRequest(users.employee.token);
  assert.equal((await patchRequest(users.director.token, rejected.body.request.id, "reject")).status, 400);
  assert.equal((await patchRequest(users.director.token, rejected.body.request.id, "reject", { reason: "Duplicate request" })).status, 200);

  const returned = await createRequest(users.employee.token);
  assert.equal((await patchRequest(users.director.token, returned.body.request.id, "return")).status, 400);
  assert.equal((await patchRequest(users.director.token, returned.body.request.id, "return", { reason: "Attach a quotation" })).status, 200);

  const audits = await prisma.auditLog.findMany({ where: { recordId: { in: [rejected.body.request.id, returned.body.request.id] } } });
  assert.ok(audits.some(audit => audit.newValue === "Rejected" && audit.reason === "Duplicate request"));
  assert.ok(audits.some(audit => audit.newValue === "Returned" && audit.reason === "Attach a quotation"));
});

test("Invalid amounts, department IDs, fund IDs, and employee-supplied authority fields are rejected", async () => {
  assert.equal((await createRequest(users.employee.token, { amount: "0" })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { amount: "12.345" })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { currency: "USD" })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { department: randomUUID() })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { department: departments.other.id })).response.status, 403);
  assert.equal((await createRequest(users.employee.token, { project: "Nonexistent project" })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { fundId: randomUUID() })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { project: "" })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { project: unassignedProject.code })).response.status, 400);
  assert.equal((await createRequest(users.employee.token, { requesterId: users.otherEmployee.id })).response.status, 400);
  assert.equal((await fetch(`${BASE}/requests?status=not-a-status`, {
    headers: { Authorization: `Bearer ${users.employee.token}` }
  })).status, 400);
});
