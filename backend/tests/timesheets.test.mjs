import "./test-env.mjs";
import express from "express";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { signAccessToken } from "../src/utils/tokens.js";
import { createTimesheetsRouter, handleTimesheetError } from "../src/routes/timesheets.js";

const BASE = process.env.TEST_API_BASE;
const prisma = new PrismaClient();
const runId = randomUUID();
const users = {};
const departments = {};
const projects = {};
const userIds = [];
const departmentIds = [];
const projectIds = [];
const timesheetIds = [];
let fund;
let failureServer;

async function call(base, path, { token, method = "GET", body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  return { response, body: await response.json() };
}

async function createDraft({
  owner = "employee",
  departmentId = departments.assigned.id,
  workDate,
  activities = []
}) {
  const result = await call(BASE, "/timesheets", {
    method: "POST",
    token: users[owner].token,
    body: { workDate, departmentId, activities }
  });
  if (result.response.ok) timesheetIds.push(result.body.timesheet.id);
  return result;
}

function activity(projectId, minutesSpent = 60, description = "Synthetic QA activity") {
  return { projectId, description, minutesSpent };
}

async function startAuditFailureServer() {
  const app = express();
  app.use(express.json());
  app.use("/timesheets", createTimesheetsRouter({
    client: prisma,
    writeAudit: async () => {
      throw new Error("Injected audit write failure");
    }
  }));
  app.use(handleTimesheetError);
  app.use((error, req, res, next) => {
    res.status(500).json({ error: "Internal server error" });
  });
  failureServer = await new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
    server.once("error", reject);
  });
  return `http://127.0.0.1:${failureServer.address().port}`;
}

before(async () => {
  for (const [key, role] of Object.entries({
    employee: "Employee",
    otherEmployee: "Employee",
    director: "Director",
    otherDirector: "Director",
    executiveDirector: "Executive Director",
    administrator: "Administrator"
  })) {
    const user = await prisma.user.create({
      data: {
        name: `Timesheet QA ${key}`,
        email: `timesheet-${runId}-${key}@test.invalid`,
        passwordHash: "test-only",
        role,
        active: true
      }
    });
    users[key] = { ...user, token: signAccessToken(user) };
    userIds.push(user.id);
  }

  departments.assigned = await prisma.department.create({
    data: { name: `Timesheet QA Assigned ${runId}` }
  });
  departments.other = await prisma.department.create({
    data: { name: `Timesheet QA Other ${runId}` }
  });
  departmentIds.push(departments.assigned.id, departments.other.id);

  await prisma.userDepartment.createMany({
    data: [
      { userId: users.employee.id, departmentId: departments.assigned.id },
      { userId: users.otherEmployee.id, departmentId: departments.other.id },
      { userId: users.director.id, departmentId: departments.assigned.id },
      { userId: users.otherDirector.id, departmentId: departments.other.id }
    ]
  });

  fund = await prisma.fund.create({
    data: { name: `Timesheet QA Fund ${runId}`, openingBalance: "0.00" }
  });
  projects.assigned = await prisma.project.create({
    data: {
      name: `Timesheet QA Assigned Project ${runId}`,
      code: `TSQA-A-${runId}`,
      fundId: fund.id
    }
  });
  projects.other = await prisma.project.create({
    data: {
      name: `Timesheet QA Other Project ${runId}`,
      code: `TSQA-O-${runId}`,
      fundId: fund.id
    }
  });
  projectIds.push(projects.assigned.id, projects.other.id);
  await prisma.projectDepartment.createMany({
    data: [
      { projectId: projects.assigned.id, departmentId: departments.assigned.id },
      { projectId: projects.other.id, departmentId: departments.other.id }
    ]
  });
});

after(async () => {
  if (failureServer) {
    await new Promise(resolve => failureServer.close(resolve));
  }
  await prisma.auditLog.deleteMany({
    where: { recordType: "Timesheet", recordId: { in: timesheetIds } }
  });
  await prisma.timesheetActivity.deleteMany({
    where: { timesheetId: { in: timesheetIds } }
  });
  await prisma.timesheet.deleteMany({ where: { id: { in: timesheetIds } } });
  await prisma.projectDepartment.deleteMany({
    where: { projectId: { in: projectIds } }
  });
  await prisma.userDepartment.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  if (fund) await prisma.fund.deleteMany({ where: { id: fund.id } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.department.deleteMany({ where: { id: { in: departmentIds } } });
  await prisma.$disconnect();
});

test("authentication, explicit roles, and department visibility are enforced", async () => {
  assert.equal((await call(BASE, "/timesheets/mine")).response.status, 401);
  assert.equal((await call(BASE, "/timesheets/mine", { token: users.administrator.token })).response.status, 403);
  assert.equal((await call(BASE, "/timesheets/director-queue", { token: users.executiveDirector.token })).response.status, 403);
  assert.equal((await call(BASE, "/timesheets/ed-queue", { token: users.director.token })).response.status, 403);
  assert.equal((await createDraft({
    owner: "employee",
    departmentId: departments.other.id,
    workDate: "2026-10-01"
  })).response.status, 403);
  assert.equal((await createDraft({
    owner: "director",
    workDate: "2026-10-02"
  })).response.status, 403);
});

test("timesheet options include only departments and projects assigned to the caller", async () => {
  const employeeOptions = await call(BASE, "/timesheets/options", { token: users.employee.token });
  assert.equal(employeeOptions.response.status, 200);
  assert.deepEqual(employeeOptions.body.departments.map(department => department.id), [departments.assigned.id]);
  assert.deepEqual(employeeOptions.body.departments[0].projects.map(project => project.id), [projects.assigned.id]);

  const directorOptions = await call(BASE, "/timesheets/options", { token: users.director.token });
  assert.equal(directorOptions.response.status, 200);
  assert.deepEqual(directorOptions.body.departments.map(department => department.id), [departments.assigned.id]);
  assert.deepEqual(directorOptions.body.departments[0].projects.map(project => project.id), [projects.assigned.id]);

  const executiveOptions = await call(BASE, "/timesheets/options", { token: users.executiveDirector.token });
  assert.equal(executiveOptions.response.status, 200);
  assert.ok(executiveOptions.body.departments.some(department => department.id === departments.assigned.id));
  assert.ok(executiveOptions.body.departments.some(department => department.id === departments.other.id));
  assert.equal((await call(BASE, "/timesheets/options", { token: users.administrator.token })).response.status, 403);
});

test("employees can save empty drafts, edit activities, and page through their own records", async () => {
  const first = await createDraft({ workDate: "2026-10-03" });
  assert.equal(first.response.status, 201);
  assert.equal(first.body.timesheet.status, "DRAFT");
  assert.deepEqual(first.body.timesheet.activities, []);

  const edited = await call(BASE, `/timesheets/${first.body.timesheet.id}`, {
    method: "PUT",
    token: users.employee.token,
    body: {
      workDate: "2026-10-03",
      departmentId: departments.assigned.id,
      activities: [
        activity(projects.assigned.id, 45),
        activity(projects.assigned.id, 75, "Second synthetic activity")
      ]
    }
  });
  assert.equal(edited.response.status, 200);
  assert.equal(edited.body.timesheet.activities.length, 2);

  const second = await createDraft({ workDate: "2026-10-04" });
  assert.equal(second.response.status, 201);
  const page = await call(BASE, "/timesheets/mine?limit=1", { token: users.employee.token });
  assert.equal(page.response.status, 200);
  assert.equal(page.body.timesheets.length, 1);
  assert.ok(page.body.nextCursor);
  const next = await call(BASE, `/timesheets/mine?limit=1&cursor=${page.body.nextCursor}`, {
    token: users.employee.token
  });
  assert.equal(next.response.status, 200);
  assert.equal(next.body.timesheets.length, 1);
  assert.notEqual(next.body.timesheets[0].id, page.body.timesheets[0].id);
  assert.equal((await call(BASE, "/timesheets/mine?limit=51", { token: users.employee.token })).response.status, 400);
  assert.equal((await call(BASE, "/timesheets/mine?cursor=unknown", { token: users.employee.token })).response.status, 400);
  assert.equal((await call(BASE, `/timesheets/${first.body.timesheet.id}`, {
    token: users.otherEmployee.token
  })).response.status, 404);
  assert.equal((await call(BASE, `/timesheets/${first.body.timesheet.id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 200);
});

test("date, activity, project assignment, and daily duration validation are enforced", async () => {
  const base = { departmentId: departments.assigned.id, activities: [] };
  assert.equal((await call(BASE, "/timesheets", {
    method: "POST",
    token: users.employee.token,
    body: { ...base, workDate: "2026-02-30" }
  })).response.status, 400);

  for (const minutesSpent of [0, -1, 1441, 1.5, "60"]) {
    const result = await createDraft({
      workDate: `2026-11-${String(1 + [0, -1, 1441, 1.5, "60"].indexOf(minutesSpent)).padStart(2, "0")}`,
      activities: [activity(projects.assigned.id, minutesSpent)]
    });
    assert.equal(result.response.status, 400);
  }
  assert.equal((await createDraft({
    workDate: "2026-11-10",
    activities: [activity(projects.assigned.id, 1000), activity(projects.assigned.id, 441)]
  })).response.status, 400);
  assert.equal((await createDraft({
    workDate: "2026-11-11",
    activities: [activity(projects.assigned.id, 1440)]
  })).response.status, 201);
  assert.equal((await createDraft({
    workDate: "2026-11-12",
    activities: [activity(projects.other.id)]
  })).response.status, 400);

  const emptyDraft = await createDraft({ workDate: "2026-11-13" });
  assert.equal((await call(BASE, `/timesheets/${emptyDraft.body.timesheet.id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 400);
});

test("Director and ED queues are scoped and the full workflow is audited", async () => {
  const assigned = await createDraft({
    workDate: "2026-12-01",
    activities: [activity(projects.assigned.id)]
  });
  const other = await createDraft({
    owner: "otherEmployee",
    departmentId: departments.other.id,
    workDate: "2026-12-02",
    activities: [activity(projects.other.id)]
  });
  assert.equal((await call(BASE, `/timesheets/${assigned.body.timesheet.id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 200);
  assert.equal((await call(BASE, `/timesheets/${other.body.timesheet.id}/submit`, {
    method: "PATCH",
    token: users.otherEmployee.token,
    body: {}
  })).response.status, 200);

  const directorQueue = await call(BASE, "/timesheets/director-queue", { token: users.director.token });
  assert.equal(directorQueue.response.status, 200);
  assert.ok(directorQueue.body.timesheets.some(t => t.id === assigned.body.timesheet.id));
  assert.ok(!directorQueue.body.timesheets.some(t => t.id === other.body.timesheet.id));
  assert.equal((await call(BASE, `/timesheets/${other.body.timesheet.id}/director/forward`, {
    method: "PATCH",
    token: users.director.token,
    body: {}
  })).response.status, 404);
  assert.equal((await call(BASE, "/timesheets/director-queue?departmentId=unassigned", {
    token: users.director.token
  })).response.status, 403);

  const forwarded = await call(BASE, `/timesheets/${assigned.body.timesheet.id}/director/forward`, {
    method: "PATCH",
    token: users.director.token,
    body: {}
  });
  assert.equal(forwarded.response.status, 200);
  assert.equal(forwarded.body.timesheet.status, "ED_REVIEW");
  assert.equal((await call(BASE, `/timesheets/${other.body.timesheet.id}/director/forward`, {
    method: "PATCH",
    token: users.otherDirector.token,
    body: {}
  })).response.status, 200);
  const edQueue = await call(BASE, "/timesheets/ed-queue", { token: users.executiveDirector.token });
  assert.ok(edQueue.body.timesheets.some(t => t.id === assigned.body.timesheet.id));
  assert.ok(edQueue.body.timesheets.some(t => t.id === other.body.timesheet.id));

  const approved = await call(BASE, `/timesheets/${assigned.body.timesheet.id}/ed/approve`, {
    method: "PATCH",
    token: users.executiveDirector.token,
    body: {}
  });
  assert.equal(approved.response.status, 200);
  assert.equal(approved.body.timesheet.status, "APPROVED");
  assert.equal((await call(BASE, `/timesheets/${assigned.body.timesheet.id}`, {
    method: "PUT",
    token: users.employee.token,
    body: {
      workDate: "2026-12-01",
      departmentId: departments.assigned.id,
      activities: [activity(projects.assigned.id)]
    }
  })).response.status, 409);

  const logs = await prisma.auditLog.findMany({
    where: { recordType: "Timesheet", recordId: assigned.body.timesheet.id }
  });
  assert.deepEqual(
    logs.filter(log => log.action !== "Timesheet draft saved").map(log => log.action).sort(),
    ["Timesheet approved by Executive Director", "Timesheet forwarded by Director", "Timesheet submitted"].sort()
  );
  assert.ok(logs.some(log => log.userId === users.director.id && log.role === "Director"));
  assert.ok(logs.some(log => log.userId === users.executiveDirector.id && log.role === "Executive Director"));
});

test("Director and ED returns require reasons; resubmission preserves identity and audit history", async () => {
  const created = await createDraft({
    workDate: "2026-12-03",
    activities: [activity(projects.assigned.id, 80)]
  });
  const id = created.body.timesheet.id;
  assert.equal((await call(BASE, `/timesheets/${id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 200);
  const firstSubmission = await prisma.timesheet.findUnique({ where: { id } });

  for (const reason of [undefined, "   ", "x".repeat(2001)]) {
    const result = await call(BASE, `/timesheets/${id}/director/return`, {
      method: "PATCH",
      token: users.director.token,
      ...(reason !== undefined ? { body: { reason } } : {})
    });
    assert.equal(result.response.status, 400);
  }
  const directorReturn = await call(BASE, `/timesheets/${id}/director/return`, {
    method: "PATCH",
    token: users.director.token,
    body: { reason: "  Add the project outcome.  " }
  });
  assert.equal(directorReturn.response.status, 200);
  assert.equal(directorReturn.body.timesheet.currentReturnReason, "Add the project outcome.");

  assert.equal((await call(BASE, `/timesheets/${id}`, {
    method: "PUT",
    token: users.employee.token,
    body: {
      workDate: "2026-12-04",
      departmentId: departments.assigned.id,
      activities: [activity(projects.assigned.id, 90)]
    }
  })).response.status, 409);
  assert.equal((await call(BASE, `/timesheets/${id}`, {
    method: "PUT",
    token: users.employee.token,
    body: {
      workDate: "2026-12-03",
      departmentId: departments.other.id,
      activities: [activity(projects.other.id, 90)]
    }
  })).response.status, 409);

  const edited = await call(BASE, `/timesheets/${id}`, {
    method: "PUT",
    token: users.employee.token,
    body: {
      workDate: "2026-12-03",
      departmentId: departments.assigned.id,
      activities: [activity(projects.assigned.id, 90)]
    }
  });
  assert.equal(edited.response.status, 200);
  await new Promise(resolve => setTimeout(resolve, 5));
  const resubmitted = await call(BASE, `/timesheets/${id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  });
  assert.equal(resubmitted.response.status, 200);
  assert.equal(resubmitted.body.timesheet.id, id);
  assert.equal(resubmitted.body.timesheet.workDate, "2026-12-03");
  assert.equal(resubmitted.body.timesheet.currentReturnReason, null);
  assert.ok(new Date(resubmitted.body.timesheet.submittedAt) > firstSubmission.submittedAt);

  assert.equal((await call(BASE, `/timesheets/${id}/director/forward`, {
    method: "PATCH",
    token: users.director.token,
    body: {}
  })).response.status, 200);
  const edReturn = await call(BASE, `/timesheets/${id}/ed/return`, {
    method: "PATCH",
    token: users.executiveDirector.token,
    body: { reason: "Clarify the recorded outcome." }
  });
  assert.equal(edReturn.response.status, 200);
  assert.equal(edReturn.body.timesheet.currentReturnReason, "Clarify the recorded outcome.");
  assert.equal((await call(BASE, `/timesheets/${id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 200);
  assert.equal((await call(BASE, `/timesheets/${id}/director/forward`, {
    method: "PATCH",
    token: users.director.token,
    body: {}
  })).response.status, 200);
  assert.equal((await call(BASE, `/timesheets/${id}/ed/approve`, {
    method: "PATCH",
    token: users.executiveDirector.token,
    body: {}
  })).response.status, 200);

  const logs = await prisma.auditLog.findMany({
    where: { recordType: "Timesheet", recordId: id }
  });
  const actions = logs.map(log => log.action);
  for (const expected of [
    "Timesheet submitted",
    "Timesheet returned by Director",
    "Timesheet draft updated",
    "Timesheet resubmitted",
    "Timesheet forwarded by Director",
    "Timesheet returned by Executive Director",
    "Timesheet approved by Executive Director"
  ]) assert.ok(actions.includes(expected), `Expected audit action ${expected}`);
  assert.ok(logs.some(log => log.reason === "Add the project outcome."));
  assert.ok(logs.some(log => log.reason === "Clarify the recorded outcome."));
});

test("concurrent draft creation cannot create duplicate employee/workday records", async () => {
  const workDate = "2026-12-10";
  const attempts = await Promise.all([
    createDraft({ workDate }),
    createDraft({ workDate })
  ]);
  assert.deepEqual(attempts.map(({ response }) => response.status).sort(), [201, 409]);
  const rows = await prisma.timesheet.findMany({
    where: { employeeId: users.employee.id, workDate: new Date(`${workDate}T00:00:00.000Z`) }
  });
  assert.equal(rows.length, 1);
});

test("concurrent edit and submit serialize without exceeding the daily duration limit", async () => {
  const created = await createDraft({
    workDate: "2026-12-11",
    activities: [activity(projects.assigned.id, 60)]
  });
  const id = created.body.timesheet.id;
  const [edit, submit] = await Promise.all([
    call(BASE, `/timesheets/${id}`, {
      method: "PUT",
      token: users.employee.token,
      body: {
        workDate: "2026-12-11",
        departmentId: departments.assigned.id,
        activities: [activity(projects.assigned.id, 1200)]
      }
    }),
    call(BASE, `/timesheets/${id}/submit`, {
      method: "PATCH",
      token: users.employee.token,
      body: {}
    })
  ]);
  assert.equal(submit.response.status, 200);
  assert.ok([200, 409].includes(edit.response.status));
  const stored = await prisma.timesheet.findUnique({
    where: { id },
    include: { activities: true }
  });
  assert.equal(stored.workflowStatus, "SUBMITTED");
  assert.ok(stored.activities.reduce((sum, item) => sum + item.minutesSpent, 0) <= 1440);
});

test("concurrent Director forwards produce one state transition and one audit event", async () => {
  const created = await createDraft({
    workDate: "2026-12-12",
    activities: [activity(projects.assigned.id)]
  });
  const id = created.body.timesheet.id;
  assert.equal((await call(BASE, `/timesheets/${id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  })).response.status, 200);
  const results = await Promise.all([
    call(BASE, `/timesheets/${id}/director/forward`, {
      method: "PATCH",
      token: users.director.token,
      body: {}
    }),
    call(BASE, `/timesheets/${id}/director/forward`, {
      method: "PATCH",
      token: users.director.token,
      body: {}
    })
  ]);
  assert.deepEqual(results.map(({ response }) => response.status).sort(), [200, 409]);
  const forwardLogs = await prisma.auditLog.count({
    where: {
      recordType: "Timesheet",
      recordId: id,
      action: "Timesheet forwarded by Director"
    }
  });
  assert.equal(forwardLogs, 1);
});

test("a failed audit write rolls back its workflow transition", async () => {
  const created = await createDraft({
    workDate: "2026-12-13",
    activities: [activity(projects.assigned.id)]
  });
  const id = created.body.timesheet.id;
  const beforeAuditCount = await prisma.auditLog.count({
    where: { recordType: "Timesheet", recordId: id }
  });
  const base = await startAuditFailureServer();
  const failed = await call(base, `/timesheets/${id}/submit`, {
    method: "PATCH",
    token: users.employee.token,
    body: {}
  });
  assert.equal(failed.response.status, 500);
  const stored = await prisma.timesheet.findUnique({ where: { id } });
  assert.equal(stored.workflowStatus, "DRAFT");
  assert.equal(stored.submittedAt, null);
  assert.equal(await prisma.auditLog.count({
    where: { recordType: "Timesheet", recordId: id }
  }), beforeAuditCount);
});
