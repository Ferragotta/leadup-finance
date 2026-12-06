import "./test-env.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { signAccessToken } from "../src/utils/tokens.js";
import { reserveVoucherSequence } from "../src/utils/voucher-numbering.js";

const BASE = process.env.TEST_API_BASE;
const prisma = new PrismaClient();
const runId = randomUUID();
const users = {};
const departments = {};
const requestIds = [];
const voucherIds = [];
let fund;
let project;
let firstVoucherId;

async function postVoucher(token, requestId) {
  return fetch(`${BASE}/vouchers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requestId })
  });
}

async function createVoucher(token, requestId) {
  const response = await postVoucher(token, requestId);
  const body = await response.json();
  if (response.status === 201 && body.voucher?.id) voucherIds.push(body.voucher.id);
  return { response, body };
}

async function postPayment(token, voucherId, body) {
  return fetch(`${BASE}/vouchers/${encodeURIComponent(voucherId)}/payment`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

function voucherNumberParts(id) {
  const match = id.match(/^PV-(\d{4})-(\d{4})$/);
  assert.ok(match, `Invalid voucher number: ${id}`);
  return { year: Number(match[1]), number: Number(match[2]) };
}

async function createRequest({ owner, department, status = "Approved", projectName = project.name, amount = "1250.50" }) {
  const id = randomUUID();
  requestIds.push(id);
  return prisma.paymentRequest.create({
    data: {
      id,
      title: `Task 12D request ${id}`,
      requesterId: users[owner].id,
      department,
      project: projectName,
      amount: new Prisma.Decimal(amount),
      date: "2026-12-01",
      status,
      purpose: "Voucher API integration test"
    }
  });
}

async function findUnusedSequenceYears(transaction, count) {
  const existing = await transaction.voucherSequence.findMany({ select: { year: true } });
  const used = new Set(existing.map(({ year }) => year));
  const currentYear = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Lagos",
    year: "numeric"
  }).format(new Date());
  used.add(Number(currentYear));
  const seed = Number.parseInt(runId.replace(/-/g, "").slice(0, 8), 16);
  const start = 1000 + (seed % 9000);
  const years = [];
  for (let offset = 0; offset < 9000 && years.length < count; offset++) {
    const year = 1000 + ((start - 1000 + offset) % 9000);
    if (!used.has(year)) {
      used.add(year);
      years.push(year);
    }
  }
  assert.equal(years.length, count, "test database needs unused sequence years");
  return years;
}

before(async () => {
  for (const [key, role] of Object.entries({
    employee: "Employee",
    otherEmployee: "Employee",
    director: "Director",
    otherDirector: "Director",
    executiveDirector: "Executive Director"
  })) {
    users[key] = await prisma.user.create({
      data: {
        name: `Task 12D ${key}`,
        email: `task-12d-${runId}-${key}@test.invalid`,
        passwordHash: "test-only",
        role
      }
    });
    users[key].token = signAccessToken(users[key]);
  }

  departments.assigned = await prisma.department.create({ data: { name: `Task 12D Assigned ${runId}` } });
  departments.other = await prisma.department.create({ data: { name: `Task 12D Other ${runId}` } });
  await prisma.userDepartment.createMany({
    data: [
      { userId: users.employee.id, departmentId: departments.assigned.id },
      { userId: users.otherEmployee.id, departmentId: departments.other.id },
      { userId: users.director.id, departmentId: departments.assigned.id },
      { userId: users.otherDirector.id, departmentId: departments.other.id }
    ]
  });

  fund = await prisma.fund.create({
    data: { name: `Task 12D Fund ${runId}`, openingBalance: "10000.00" }
  });
  project = await prisma.project.create({
    data: { name: `Task 12D Project ${runId}`, code: `T12D-${runId}`, fundId: fund.id }
  });
});

after(async () => {
  const userIds = Object.values(users).filter(Boolean).map(user => user.id);
  if (fund) await prisma.cashbookTransaction.deleteMany({ where: { fundId: fund.id } });
  await prisma.cashbookTransaction.deleteMany({ where: { voucherId: { in: voucherIds } } });
  await prisma.paymentVoucher.deleteMany({ where: { requestId: { in: requestIds } } });
  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: { in: userIds } }, { recordId: { in: requestIds } }] }
  });
  await prisma.paymentRequest.deleteMany({ where: { id: { in: requestIds } } });
  await prisma.userDepartment.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (project) await prisma.project.deleteMany({ where: { id: project.id } });
  if (fund) await prisma.fund.deleteMany({ where: { id: fund.id } });
  await prisma.department.deleteMany({
    where: { id: { in: Object.values(departments).filter(Boolean).map(department => department.id) } }
  });
  await prisma.$disconnect();
});

test("Executive Director generates one exact-amount voucher with an audit record", async () => {
  const request = await createRequest({ owner: "employee", department: departments.assigned.name });
  const countersBefore = await prisma.voucherSequence.findMany({ select: { year: true, lastNumber: true } });
  const countersByYear = new Map(countersBefore.map(({ year, lastNumber }) => [year, lastNumber]));
  const { response, body } = await createVoucher(users.executiveDirector.token, request.id);

  assert.equal(response.status, 201);
  const { year, number } = voucherNumberParts(body.voucher.id);
  assert.equal(number, (countersByYear.get(year) || 0) + 1);
  firstVoucherId = body.voucher.id;
  assert.equal(body.voucher.requestId, request.id);
  assert.equal(body.voucher.payee, users.employee.name);
  assert.equal(body.voucher.fund.id, fund.id);
  assert.equal(body.voucher.approvedAmount, request.amount.toString());
  assert.equal(body.voucher.approvalStatus, "Approved");
  assert.equal(body.voucher.paymentStatus, "Pending");

  const audit = await prisma.auditLog.findFirst({
    where: { recordType: "PaymentVoucher", recordId: body.voucher.id }
  });
  assert.equal(audit.action, "Payment voucher generated");
  assert.equal(audit.userId, users.executiveDirector.id);
  assert.equal(JSON.parse(audit.newValue).requestId, request.id);

  const duplicate = await postVoucher(users.executiveDirector.token, request.id);
  assert.equal(duplicate.status, 409);
  assert.equal(await prisma.paymentVoucher.count({ where: { requestId: request.id } }), 1);
  const after = await prisma.voucherSequence.findUnique({ where: { year } });
  assert.equal(after.lastNumber, number);
});

test("voucher list and detail enforce employee ownership and director department access", async () => {
  const assignedRequest = await createRequest({ owner: "employee", department: departments.assigned.name });
  const otherRequest = await createRequest({ owner: "otherEmployee", department: departments.other.name });
  const assignedVoucher = await createVoucher(users.executiveDirector.token, assignedRequest.id);
  const otherVoucher = await createVoucher(users.executiveDirector.token, otherRequest.id);
  assert.equal(assignedVoucher.response.status, 201);
  assert.equal(otherVoucher.response.status, 201);

  const employeeList = await fetch(`${BASE}/vouchers`, {
    headers: { Authorization: `Bearer ${users.employee.token}` }
  });
  const employeeBody = await employeeList.json();
  assert.equal(employeeList.status, 200);
  assert.deepEqual(
    employeeBody.vouchers.map(voucher => voucher.id).sort(),
    [firstVoucherId, assignedVoucher.body.voucher.id].sort()
  );

  const directorList = await fetch(`${BASE}/vouchers`, {
    headers: { Authorization: `Bearer ${users.director.token}` }
  });
  const directorBody = await directorList.json();
  assert.equal(directorList.status, 200);
  assert.deepEqual(
    directorBody.vouchers.map(voucher => voucher.id).sort(),
    [firstVoucherId, assignedVoucher.body.voucher.id].sort()
  );

  const otherDirectorList = await fetch(`${BASE}/vouchers`, {
    headers: { Authorization: `Bearer ${users.otherDirector.token}` }
  });
  const otherDirectorBody = await otherDirectorList.json();
  assert.equal(otherDirectorList.status, 200);
  assert.deepEqual(otherDirectorBody.vouchers.map(voucher => voucher.id), [otherVoucher.body.voucher.id]);

  const executiveList = await fetch(`${BASE}/vouchers`, {
    headers: { Authorization: `Bearer ${users.executiveDirector.token}` }
  });
  assert.equal(executiveList.status, 200);
  assert.equal((await executiveList.json()).vouchers.length, 3);

  const hiddenVoucher = await fetch(`${BASE}/vouchers/${otherVoucher.body.voucher.id}`, {
    headers: { Authorization: `Bearer ${users.employee.token}` }
  });
  assert.equal(hiddenVoucher.status, 404);
  const visibleVoucher = await fetch(`${BASE}/vouchers/${assignedVoucher.body.voucher.id}`, {
    headers: { Authorization: `Bearer ${users.employee.token}` }
  });
  assert.equal(visibleVoucher.status, 200);
});

test("voucher generation requires Executive Director authority, final approval, and a linked project fund", async () => {
  const approvedRequest = await createRequest({ owner: "employee", department: departments.assigned.name });
  const pendingRequest = await createRequest({
    owner: "employee",
    department: departments.assigned.name,
    status: "ED approval"
  });
  const paidRequest = await createRequest({
    owner: "employee",
    department: departments.assigned.name,
    status: "Paid"
  });
  const projectlessRequest = await createRequest({
    owner: "employee",
    department: departments.assigned.name,
    projectName: ""
  });

  assert.equal((await postVoucher(users.employee.token, approvedRequest.id)).status, 403);
  assert.equal((await postVoucher(users.director.token, approvedRequest.id)).status, 403);
  assert.equal((await postVoucher(users.executiveDirector.token, pendingRequest.id)).status, 409);
  assert.equal((await postVoucher(users.executiveDirector.token, paidRequest.id)).status, 409);
  assert.equal((await postVoucher(users.executiveDirector.token, projectlessRequest.id)).status, 409);
  assert.equal((await postVoucher(users.executiveDirector.token, randomUUID())).status, 404);
  assert.equal((await postVoucher(users.executiveDirector.token, "")).status, 400);
  assert.equal((await fetch(`${BASE}/vouchers`)).status, 401);
});

test("voucher numbers increment transactionally and reset for a new year", async () => {
  const rollbackMessage = "force test sequence transaction rollback";
  await assert.rejects(
    prisma.$transaction(async tx => {
      // Serialize test-run allocation; the transaction is deliberately rolled back below.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(1280262996, 1162758980) IS NULL AS locked`;
      const [firstYear, nextYear, rollbackYear] = await findUnusedSequenceYears(tx, 3);

      const first = await reserveVoucherSequence(tx, firstYear);
      const second = await reserveVoucherSequence(tx, firstYear);
      const nextYearFirst = await reserveVoucherSequence(tx, nextYear);
      assert.equal(first, 1);
      assert.equal(second, 2);
      assert.equal(nextYearFirst, 1);

      await tx.$executeRaw`SAVEPOINT voucher_sequence_rollback_test`;
      await reserveVoucherSequence(tx, rollbackYear);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT voucher_sequence_rollback_test`;
      const afterRollback = await reserveVoucherSequence(tx, rollbackYear);
      assert.equal(afterRollback, 1);

      throw new Error(rollbackMessage);
    }, { maxWait: 10000, timeout: 30000 }),
    new RegExp(rollbackMessage)
  );
});

test("payment confirmation is authorised, atomic, audited, balance-checked, and idempotent", async () => {
  const request = await createRequest({ owner: "employee", department: departments.assigned.name });
  const created = await createVoucher(users.executiveDirector.token, request.id);
  assert.equal(created.response.status, 201);
  const voucherId = created.body.voucher.id;
  const payment = {
    paymentDate: "2026-12-05",
    paymentMethod: "Bank transfer",
    paymentRef: `PAY-${runId}`
  };

  assert.equal((await postPayment(users.employee.token, voucherId, payment)).status, 403);
  assert.equal((await postPayment(users.executiveDirector.token, voucherId, {})).status, 400);

  const responses = await Promise.all([
    postPayment(users.executiveDirector.token, voucherId, payment),
    postPayment(users.executiveDirector.token, voucherId, payment)
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const completed = await responses.find(response => response.status === 200).json();
  assert.equal(completed.voucher.paymentStatus, "Paid");
  assert.equal(completed.voucher.request.status, "Paid");
  assert.equal(completed.transaction.reference, voucherId);
  assert.equal(completed.transaction.type, "Payment");
  assert.equal(completed.transaction.amount, "1250.5");
  assert.equal(await prisma.cashbookTransaction.count({ where: { voucherId } }), 1);
  assert.equal(await prisma.paymentRequest.findUnique({ where: { id: request.id } }).then(row => row.status), "Paid");

  const audits = await prisma.auditLog.findMany({ where: { recordId: voucherId, action: "Voucher payment confirmed" } });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].userId, users.executiveDirector.id);

  const cashbookResponse = await fetch(`${BASE}/cashbook`, {
    headers: { Authorization: `Bearer ${users.executiveDirector.token}` }
  });
  assert.equal(cashbookResponse.status, 200);
  const cashbook = await cashbookResponse.json();
  assert.ok(cashbook.transactions.some(transaction => transaction.id === completed.transaction.id));
  assert.equal((await fetch(`${BASE}/cashbook`, {
    headers: { Authorization: `Bearer ${users.director.token}` }
  })).status, 403);
});

test("payment confirmation refuses to reduce a fund below zero", async () => {
  const request = await createRequest({
    owner: "employee",
    department: departments.assigned.name,
    amount: "10000.01"
  });
  const created = await createVoucher(users.executiveDirector.token, request.id);
  assert.equal(created.response.status, 201);
  const response = await postPayment(users.executiveDirector.token, created.body.voucher.id, {
    paymentDate: "2026-12-05",
    paymentMethod: "Bank transfer",
    paymentRef: `OVERDRAW-${runId}`
  });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Insufficient available fund balance/);
  assert.equal(await prisma.cashbookTransaction.count({ where: { voucherId: created.body.voucher.id } }), 0);
  assert.equal((await prisma.paymentVoucher.findUnique({ where: { id: created.body.voucher.id } })).paymentStatus, "Pending");
});

test("payment confirmation fails closed when the fund contains an unrecognized ledger type", async () => {
  const request = await createRequest({ owner: "employee", department: departments.assigned.name });
  const created = await createVoucher(users.executiveDirector.token, request.id);
  assert.equal(created.response.status, 201);
  await prisma.cashbookTransaction.create({
    data: {
      id: randomUUID(),
      date: "2026-12-01",
      reference: `UNKNOWN-${runId}`,
      type: "Unrecognized",
      description: "Test-only unrecognized ledger row",
      fundId: fund.id,
      department: departments.assigned.name,
      amount: "1.00",
      method: "test",
      recordedDate: "2026-12-01"
    }
  });

  const payment = await postPayment(users.executiveDirector.token, created.body.voucher.id, {
    paymentDate: "2026-12-05",
    paymentMethod: "Bank transfer",
    paymentRef: `UNKNOWN-${runId}`
  });
  assert.equal(payment.status, 409);
  assert.match((await payment.json()).error, /reconciled/);
  assert.equal(await prisma.cashbookTransaction.count({ where: { voucherId: created.body.voucher.id } }), 0);
  const cashbook = await fetch(`${BASE}/cashbook`, {
    headers: { Authorization: `Bearer ${users.executiveDirector.token}` }
  });
  assert.equal(cashbook.status, 409);
});

test("concurrent voucher generation receives distinct consecutive numbers", async () => {
  const firstRequest = await createRequest({ owner: "employee", department: departments.assigned.name });
  const secondRequest = await createRequest({ owner: "otherEmployee", department: departments.other.name });
  const countersBefore = await prisma.voucherSequence.findMany({ select: { year: true, lastNumber: true } });
  const countersByYear = new Map(countersBefore.map(({ year, lastNumber }) => [year, lastNumber]));

  const results = await Promise.all([
    createVoucher(users.executiveDirector.token, firstRequest.id),
    createVoucher(users.executiveDirector.token, secondRequest.id)
  ]);
  assert.deepEqual(results.map(({ response }) => response.status), [201, 201]);
  const numbersByYear = new Map();
  for (const { body } of results) {
    const { year, number } = voucherNumberParts(body.voucher.id);
    numbersByYear.set(year, [...(numbersByYear.get(year) || []), number]);
  }
  for (const [year, numbers] of numbersByYear) {
    const previousNumber = countersByYear.get(year) || 0;
    numbers.sort((left, right) => left - right);
    assert.deepEqual(numbers, numbers.map((_, index) => previousNumber + index + 1));
    const after = await prisma.voucherSequence.findUnique({ where: { year } });
    assert.equal(after.lastNumber, previousNumber + numbers.length);
  }
  assert.equal(new Set(results.map(({ body }) => body.voucher.id)).size, 2);

  const duplicateRequest = await createRequest({ owner: "employee", department: departments.assigned.name });
  const duplicateCountersBefore = await prisma.voucherSequence.findMany({ select: { year: true, lastNumber: true } });
  const duplicateCountersByYear = new Map(duplicateCountersBefore.map(({ year, lastNumber }) => [year, lastNumber]));
  const duplicateResults = await Promise.all([
    createVoucher(users.executiveDirector.token, duplicateRequest.id),
    createVoucher(users.executiveDirector.token, duplicateRequest.id)
  ]);
  assert.deepEqual(duplicateResults.map(({ response }) => response.status).sort(), [201, 409]);
  assert.equal(await prisma.paymentVoucher.count({ where: { requestId: duplicateRequest.id } }), 1);
  const createdDuplicate = duplicateResults.find(({ response }) => response.status === 201);
  const { year, number } = voucherNumberParts(createdDuplicate.body.voucher.id);
  const afterDuplicate = await prisma.voucherSequence.findUnique({ where: { year } });
  assert.equal(afterDuplicate.lastNumber, (duplicateCountersByYear.get(year) || 0) + 1);
  assert.equal(number, afterDuplicate.lastNumber);
});
