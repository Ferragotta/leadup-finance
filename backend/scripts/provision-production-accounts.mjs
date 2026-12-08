import { config as loadDotenv } from "dotenv";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";

const PRODUCTION_PROJECT_REF = "dygdgduifizqjmyezfxi";
const TEST_PROJECT_REF = "ilhaauofrnlttjrgzedg";
const PRODUCTION_DATABASE_HOST = `db.${PRODUCTION_PROJECT_REF}.supabase.co`;
const TEST_DATABASE_HOST = `db.${TEST_PROJECT_REF}.supabase.co`;
const PRODUCTION_POOLER_USER = `postgres.${PRODUCTION_PROJECT_REF}`;
const TEST_POOLER_USER = `postgres.${TEST_PROJECT_REF}`;
const EXPECTED_ORGANIZATION_DOMAIN = "leadupfoundation.org";
const transactionOptions = { maxWait: 10000, timeout: 60000, isolationLevel: "Serializable" };
let currentStage = "initialization";

const ayodeji = {
  name: "Ayodeji Folawiyo Mabogunje",
  email: "mabogunje@leadupfoundation.org",
  role: "Employee",
  departmentNames: ["ICT"]
};

const drKunle = {
  name: "Dr Kunle Omotoso",
  email: "dromotoso@leadupfoundation.org",
  role: "Executive Director",
  departmentNames: []
};

const newAccounts = [
  {
    name: "Simnom Yakubu",
    email: "yakubu@leadupfoundation.org",
    role: "Employee",
    departmentNames: ["Programmes"]
  },
  {
    name: "Hauwa Isah",
    email: "isah@leadupfoundation.org",
    role: "Employee",
    departmentNames: ["Programmes"]
  },
  {
    name: "Mrs Favour Akinwande",
    email: "favour.akinwande@leadupfoundation.org",
    role: "Employee",
    departmentNames: ["Programmes"]
  },
  {
    name: "Mrs Ibidun Omotoso",
    email: "ibidun.omotoso@leadupfoundation.org",
    role: "Director",
    departmentNames: ["*"]
  }
];

class ProvisioningError extends Error {}

function assertProductionTarget(name, value) {
  if (!value) throw new ProvisioningError(`${name} is required`);

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ProvisioningError(`${name} is not a valid PostgreSQL URL`);
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password) {
    throw new ProvisioningError(`${name} must be a credentialed PostgreSQL URL`);
  }

  let username;
  try {
    username = decodeURIComponent(url.username);
  } catch {
    throw new ProvisioningError(`${name} has an invalid database username`);
  }

  const hostname = url.hostname.toLowerCase();
  const databaseName = url.pathname.replace(/^\/+/, "").toLowerCase();
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase();
  if (!["require", "verify-ca", "verify-full"].includes(sslMode)) {
    throw new ProvisioningError(`${name} must explicitly require TLS`);
  }
  if (hostname === TEST_DATABASE_HOST || username === TEST_POOLER_USER) {
    throw new ProvisioningError(`${name} targets the dedicated test database`);
  }

  const isExpectedDirectHost = hostname === PRODUCTION_DATABASE_HOST
    && ["postgres", PRODUCTION_POOLER_USER].includes(username);
  const isExpectedPooler = hostname.endsWith(".pooler.supabase.com")
    && username === PRODUCTION_POOLER_USER;
  const isExpectedPort = isExpectedDirectHost
    ? !url.port || url.port === "5432"
    : ["5432", "6543"].includes(url.port);
  if ((!isExpectedDirectHost && !isExpectedPooler) || !isExpectedPort || databaseName !== "postgres") {
    throw new ProvisioningError(`${name} does not target the approved production database`);
  }
}

function assertDatabaseConfiguration() {
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../.env");
  loadDotenv({ path: envPath });

  if (process.env.NODE_ENV === "test") {
    throw new ProvisioningError("Production provisioning cannot run in the test environment");
  }
  assertProductionTarget("DATABASE_URL", process.env.DATABASE_URL);
  assertProductionTarget("DIRECT_URL", process.env.DIRECT_URL);
}

function assertOrganizationEmail(email) {
  const domain = email.trim().toLowerCase().split("@").pop();
  const configuredDomains = (process.env.ALLOWED_EMAIL_DOMAINS || "")
    .split(",")
    .map(value => value.trim().toLowerCase().replace(/^["']|["']$/g, ""))
    .filter(Boolean);

  if (domain !== EXPECTED_ORGANIZATION_DOMAIN || !configuredDomains.includes(domain)) {
    throw new ProvisioningError("An account email does not match the configured organizational domain");
  }
}

function makeInitialPassword() {
  return randomBytes(32).toString("base64url");
}

async function readLine(prompt) {
  await new Promise(resolve => stdout.write(prompt, resolve));
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let buffer = "";
    const handler = (data) => {
      const chunk = data.toString();
      for (let i = 0; i < chunk.length; i++) {
        const char = chunk[i];
        if (char === "\n") {
          stdin.removeListener("data", handler);
          stdin.pause();
          resolve(buffer.trim());
          return;
        }
        if (char === "\r") continue;
        if (char === "\b" || char === "\x7f") {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        if (char === "\x03") {
          stdin.removeListener("data", handler);
          stdin.pause();
          reject(new ProvisioningError("Authorization cancelled"));
          return;
        }
        buffer += char;
        stdout.write(char);
      }
    };
    stdin.on("data", handler);
  });
}

async function readHiddenPassword() {
  await new Promise(resolve => stdout.write("Executive Director password (input hidden): ", resolve));
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let buffer = "";
    const handler = (data) => {
      const chunk = data.toString();
      for (let i = 0; i < chunk.length; i++) {
        const char = chunk[i];
        if (char === "\n" || char === "\r") {
          stdin.removeListener("data", handler);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          resolve(buffer);
          return;
        }
        if (char === "\b" || char === "\x7f") {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        if (char === "\x03") {
          stdin.removeListener("data", handler);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          reject(new ProvisioningError("Authorization cancelled"));
          return;
        }
        buffer += char;
      }
    };
    stdin.on("data", handler);
  });
}

async function assertPasswordChangeColumn(prisma) {
  const [column] = await prisma.$queryRaw`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'User'
        AND column_name = 'mustChangePassword'
    ) AS "present"
  `;
  if (!column?.present) {
    throw new ProvisioningError("The password-change migration is not applied; no accounts were changed");
  }
}

function departmentIdsFor(account, departments) {
  if (account.role === "Executive Director") return [];
  if (account.departmentNames.length === 1 && account.departmentNames[0] === "*") {
    if (account.role !== "Director" || departments.length === 0) {
      throw new ProvisioningError("All-department access is only valid for a Director with existing departments");
    }
    return departments.map(department => department.id);
  }

  const ids = account.departmentNames.map(name => {
    const department = departments.find(item => item.name.toLowerCase() === name.toLowerCase());
    if (!department) throw new ProvisioningError(`Required department is missing: ${name}`);
    return department.id;
  });

  if (account.role === "Employee" && ids.length !== 1) {
    throw new ProvisioningError("Employees must have exactly one department");
  }
  if (account.role === "Director" && ids.length === 0) {
    throw new ProvisioningError("Directors must have at least one department");
  }
  return ids;
}

function summarize(account, departmentIds, departments) {
  return {
    name: account.name,
    email: account.email,
    role: account.role,
    departments: account.role === "Executive Director"
      ? ["Organization-wide access"]
      : departments.filter(department => departmentIds.includes(department.id)).map(department => department.name)
  };
}

function sameIds(left, right) {
  return left.length === right.length && left.every(id => right.includes(id));
}

function assertUserIdentity(user, expected) {
  if (!user || user.name.trim().toLowerCase() !== expected.name.toLowerCase()) {
    throw new ProvisioningError(`The expected existing account was not found: ${expected.name}`);
  }
}

async function lockUser(tx, id) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
}

async function setDepartments(tx, userId, departmentIds) {
  await tx.userDepartment.deleteMany({ where: { userId } });
  if (departmentIds.length) {
    await tx.userDepartment.createMany({
      data: departmentIds.map(departmentId => ({ userId, departmentId }))
    });
  }
}

async function recordAudit(tx, {
  action,
  targetId,
  actorId,
  actorRole,
  previousValue,
  newValue,
  approvalReference
}) {
  await tx.auditLog.create({
    data: {
      action,
      recordType: "User",
      recordId: targetId,
      previousValue: previousValue == null ? null : JSON.stringify(previousValue),
      newValue: JSON.stringify(newValue),
      userId: actorId,
      role: actorRole,
      reason: approvalReference
    }
  });
}

async function main() {
  const isBootstrap = process.argv.includes("--bootstrap");
  if (!process.argv.includes("--confirm-production") || (isBootstrap ? process.argv.length !== 4 : process.argv.length !== 3)) {
    throw new ProvisioningError("Run only with the explicit --confirm-production flag after reviewing this script");
  }
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new ProvisioningError("This script must run in a private interactive terminal");
  }

  assertDatabaseConfiguration();
  currentStage = "configuration";
  for (const account of [ayodeji, drKunle, ...newAccounts]) {
    assertOrganizationEmail(account.email);
  }

  const prisma = new PrismaClient();
  try {
    await assertPasswordChangeColumn(prisma);
    const departments = await prisma.department.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" }
    });
    const ayodejiRecord = await prisma.user.findUnique({
      where: { email: ayodeji.email },
      include: { departments: { select: { departmentId: true } } }
    });
    if (!ayodejiRecord) {
      throw new ProvisioningError("Ayodeji's account is missing; refusing to continue. Create it through a controlled process first.");
    }
    if (ayodejiRecord.name.trim().toLowerCase() !== ayodeji.name.toLowerCase()) {
      throw new ProvisioningError("Ayodeji's account name no longer matches the approved roster");
    }

    let kunleRecord = await prisma.user.findUnique({
      where: { email: drKunle.email },
      include: { departments: { select: { departmentId: true } } }
    });
    const isBootstrap = process.argv.includes("--bootstrap");

    if (isBootstrap) {
      if (kunleRecord) {
        throw new ProvisioningError("Bootstrap mode requires Dr Kunle's account to be absent; use normal mode instead");
      }
      const bootstrapPassword = await readHiddenPassword();
      const bootstrapHash = await argon2.hash(bootstrapPassword, { type: argon2.argon2id });
      globalThis.__bootstrapHash = bootstrapHash;
      console.log("Bootstrap: Dr Kunle Omotoso will be created inside the transaction as active Executive Director (mustChangePassword=true).");
      console.log("NOTE: This is a self-attributed bootstrap event; audit entries for subsequent operations will be attributed to Dr Kunle's own account.");
    } else {
      if (!kunleRecord) {
        throw new ProvisioningError("Dr Kunle's account is missing; use --bootstrap mode to create it");
      }
      if (kunleRecord.name.trim().toLowerCase() !== drKunle.name.toLowerCase()) {
        throw new ProvisioningError("Dr Kunle's account name no longer matches the approved roster");
      }
      if (kunleRecord.role !== "Executive Director" || kunleRecord.active) {
        throw new ProvisioningError("Dr Kunle's account no longer matches the approved inactive Executive Director state");
      }
    }

    currentStage = "preflight";

    // Ayodeji active check (unchanged)
    if (!ayodejiRecord.active) {
      throw new ProvisioningError("Ayodeji's account is inactive; refusing to reactivate it implicitly");
    }

    const newEmails = newAccounts.map(account => account.email);
    const conflicts = await prisma.user.findMany({
      where: {
        OR: newEmails.map(email => ({ email: { equals: email, mode: "insensitive" } }))
      },
      select: { email: true }
    });
    if (conflicts.length) {
      throw new ProvisioningError("At least one account marked for creation already exists; no accounts were changed");
    }

    let actor;
    let actorEmail;
    if (isBootstrap) {
      actorEmail = drKunle.email;
      // Dr Kunle is created inside the transaction; actor reference is assigned there
    } else {
      actorEmail = (await readLine("Existing active Executive Director's organizational email: "))
        .trim()
        .toLowerCase();
      assertOrganizationEmail(actorEmail);
      if ([ayodeji.email, drKunle.email, ...newEmails].includes(actorEmail)) {
        throw new ProvisioningError("The audit actor must be an existing account outside this provisioning roster");
      }
      actor = await prisma.user.findFirst({
        where: { email: { equals: actorEmail, mode: "insensitive" } },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          mustChangePassword: true,
          lockedUntil: true,
          passwordHash: true
        }
      });
      if (!actor || !actor.active || actor.role !== "Executive Director"
        || actor.mustChangePassword || (actor.lockedUntil && actor.lockedUntil > new Date())) {
        throw new ProvisioningError("The audit actor must be an active, unlocked Executive Director without a pending password change");
      }
    }

    const plannedAccounts = [
      { account: ayodeji, departmentIds: departmentIdsFor(ayodeji, departments) },
      { account: drKunle, departmentIds: departmentIdsFor(drKunle, departments) },
      ...newAccounts.map(account => ({ account, departmentIds: departmentIdsFor(account, departments) }))
    ];
    if (plannedAccounts.length !== 6) {
      throw new ProvisioningError("The provisioning roster must contain exactly six accounts");
    }

    console.log(`Production provisioning plan (6 accounts: Ayodeji updated, Dr Kunle ${isBootstrap ? "created (bootstrap)" : "reactivated"}, four created):`);
    console.log(`Authorized audit actor: ${actor?.name ?? drKunle.name} | ${actorEmail ?? drKunle.email} | ${actor?.role ?? drKunle.role}`);
    for (const item of plannedAccounts) {
      const summary = summarize(item.account, item.departmentIds, departments);
      console.log(`- ${summary.name} | ${summary.email} | ${summary.role} | ${summary.departments.join(", ") || "No explicit department assignments"}`);
    }
    console.log("Generated passwords will be displayed once after the transaction commits. Do not run this in a recorded terminal or CI.");
    const approvalReference = (await readLine("Management approval/change reference: "));
    if (!approvalReference) throw new ProvisioningError("An approval/change reference is required");
    const featureConfirmation = await readLine("Confirm the production password-change migration and application release are deployed (type YES): ");
    if (featureConfirmation !== "YES") {
      throw new ProvisioningError("Production password-change enforcement was not confirmed; no accounts were changed");
    }
    const confirmation = await readLine("Type REACTIVATE DR KUNLE AND PROVISION ACCOUNTS to continue: ");
    if (confirmation !== "REACTIVATE DR KUNLE AND PROVISION ACCOUNTS") {
      throw new ProvisioningError("Confirmation did not match; no accounts were changed");
    }
    currentStage = "confirmation";

    if (!isBootstrap) {
      let actorPassword = "";
      let actorAuthenticated = false;
      try {
        actorPassword = await readHiddenPassword();
        actorAuthenticated = await argon2.verify(actor.passwordHash, actorPassword);
      } finally {
        actorPassword = "";
      }
      if (!actorAuthenticated) {
        throw new ProvisioningError("Executive Director authentication failed; no accounts were changed");
      }
      currentStage = "authentication";
    }

    const passwordRecords = plannedAccounts
      .filter(({ account }) => !(isBootstrap && account.email === drKunle.email))
      .map(({ account }) => ({
        account,
        password: makeInitialPassword(),
        passwordHash: null
      }));
    for (const record of passwordRecords) {
      record.passwordHash = await argon2.hash(record.password, { type: argon2.argon2id });
    }
    const passwordsByEmail = new Map(passwordRecords.map(record => [record.account.email, record]));

    await prisma.$transaction(async tx => {
      currentStage = "transaction";
      // Bootstrap: create Dr Kunle inside the transaction if needed
      if (isBootstrap) {
        const createdKunle = await tx.user.create({
          data: {
            name: drKunle.name,
            email: drKunle.email,
            passwordHash: globalThis.__bootstrapHash,
            role: "Executive Director",
            active: true,
            mustChangePassword: true
          },
          include: { departments: { select: { departmentId: true } } }
        });
        kunleRecord = createdKunle;
        actor = createdKunle;
        actorEmail = createdKunle.email;
        await tx.auditLog.create({
          data: {
            action: "User account created (bootstrap)",
            recordType: "User",
            recordId: createdKunle.id,
            previousValue: null,
            newValue: JSON.stringify({ name: drKunle.name, email: drKunle.email, role: "Executive Director", active: true, mustChangePassword: true }),
            userId: createdKunle.id,
            role: "Executive Director",
            reason: "Self-attributed bootstrap event: first Executive Director account created during initial provisioning"
          }
        });
      }

      for (const id of [actor.id, ayodejiRecord.id, kunleRecord.id].sort()) {
        await lockUser(tx, id);
      }
      const actualDepartments = await tx.department.findMany({
        select: { id: true, name: true },
        orderBy: { name: "asc" }
      });
      const currentAyodeji = await tx.user.findUnique({
        where: { id: ayodejiRecord.id },
        include: { departments: { select: { departmentId: true } } }
      });
      const currentKunle = await tx.user.findUnique({
        where: { id: kunleRecord.id },
        include: { departments: { select: { departmentId: true } } }
      });
      if (!currentAyodeji || !currentAyodeji.active || currentAyodeji.email !== ayodeji.email
        || currentAyodeji.name.trim().toLowerCase() !== ayodeji.name.toLowerCase()) {
        throw new ProvisioningError("Ayodeji's account changed during preflight; refusing to continue");
      }
      if (!currentKunle || currentKunle.role !== "Executive Director"
        || currentKunle.email !== drKunle.email
        || currentKunle.name.trim().toLowerCase() !== drKunle.name.toLowerCase()
        || (!isBootstrap && currentKunle.active)) {
        throw new ProvisioningError("Dr Kunle's account changed during preflight; refusing to continue");
      }
      if (!isBootstrap) {
        const currentActor = await tx.user.findUnique({
          where: { id: actor.id },
          select: {
            id: true,
            email: true,
            role: true,
            active: true,
            mustChangePassword: true,
            lockedUntil: true,
            passwordHash: true
          }
        });
        if (!currentActor || !currentActor.active || currentActor.role !== "Executive Director"
          || currentActor.mustChangePassword || (currentActor.lockedUntil && currentActor.lockedUntil > new Date())
          || currentActor.email.toLowerCase() !== actorEmail
          || currentActor.passwordHash !== actor.passwordHash) {
          throw new ProvisioningError("The audit actor changed during preflight; refusing to continue");
        }
      }

      const currentConflicts = await tx.user.findMany({
        where: {
          OR: newEmails.map(email => ({ email: { equals: email, mode: "insensitive" } }))
        },
        select: { email: true }
      });
      if (currentConflicts.length) {
        throw new ProvisioningError("An account marked for creation now exists; no accounts were changed");
      }

      const ayodejiDepartmentIds = departmentIdsFor(ayodeji, actualDepartments);
      const kunleDepartmentIds = departmentIdsFor(drKunle, actualDepartments);
      const resolvedNewAccounts = newAccounts.map(account => ({
        account,
        departmentIds: departmentIdsFor(account, actualDepartments)
      }));
      const currentPlan = [
        { account: ayodeji, departmentIds: ayodejiDepartmentIds },
        { account: drKunle, departmentIds: kunleDepartmentIds },
        ...resolvedNewAccounts
      ];
      for (const item of currentPlan) {
        const reviewed = plannedAccounts.find(plan => plan.account.email === item.account.email);
        if (!reviewed || !sameIds(item.departmentIds, reviewed.departmentIds)) {
          throw new ProvisioningError("Department assignments changed after confirmation; no accounts were changed");
        }
      }

      const priorAyodeji = {
        role: currentAyodeji.role,
        active: currentAyodeji.active,
        mustChangePassword: currentAyodeji.mustChangePassword,
        departmentIds: currentAyodeji.departments.map(item => item.departmentId)
      };
      const priorKunle = {
        role: currentKunle.role,
        active: currentKunle.active,
        mustChangePassword: currentKunle.mustChangePassword,
        departmentIds: currentKunle.departments.map(item => item.departmentId)
      };

      const ayodejiPassword = passwordsByEmail.get(ayodeji.email);
      await tx.user.update({
        where: { id: currentAyodeji.id },
        data: {
          role: ayodeji.role,
          passwordHash: ayodejiPassword.passwordHash,
          mustChangePassword: true,
          failedLoginAttempts: 0,
          lockedUntil: null
        }
      });
      await setDepartments(tx, currentAyodeji.id, ayodejiDepartmentIds);
      await tx.refreshToken.updateMany({
        where: { userId: currentAyodeji.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });

      const kunlePassword = passwordsByEmail.get(drKunle.email);
      await tx.user.update({
        where: { id: currentKunle.id },
        data: {
          role: drKunle.role,
          active: true,
          ...(isBootstrap ? {} : { passwordHash: kunlePassword.passwordHash }),
          mustChangePassword: true,
          failedLoginAttempts: 0,
          lockedUntil: null
        }
      });
      await setDepartments(tx, currentKunle.id, kunleDepartmentIds);
      await tx.refreshToken.updateMany({
        where: { userId: currentKunle.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });

      const actorId = actor.id;
      const actorRole = actor.role;
      await recordAudit(tx, {
        action: "User account updated for production provisioning",
        targetId: currentAyodeji.id,
        actorId,
        actorRole,
        previousValue: priorAyodeji,
        newValue: {
          role: ayodeji.role,
          active: true,
          mustChangePassword: true,
          departmentIds: ayodejiDepartmentIds
        },
        approvalReference
      });
      await recordAudit(tx, {
        action: "User password reset",
        targetId: currentAyodeji.id,
        actorId,
        actorRole,
        previousValue: { mustChangePassword: priorAyodeji.mustChangePassword },
        newValue: { mustChangePassword: true },
        approvalReference
      });
      await recordAudit(tx, {
        action: "User account reactivated",
        targetId: currentKunle.id,
        actorId,
        actorRole,
        previousValue: priorKunle,
        newValue: {
          role: drKunle.role,
          active: true,
          mustChangePassword: true,
          departmentIds: kunleDepartmentIds
        },
        approvalReference
      });
      await recordAudit(tx, {
        action: "User password reset",
        targetId: currentKunle.id,
        actorId,
        actorRole,
        previousValue: { mustChangePassword: priorKunle.mustChangePassword },
        newValue: { mustChangePassword: true },
        approvalReference
      });

      for (const { account, departmentIds: assignedDepartmentIds } of resolvedNewAccounts) {
        const passwordRecord = passwordsByEmail.get(account.email);
        const created = await tx.user.create({
          data: {
            name: account.name,
            email: account.email,
            role: account.role,
            passwordHash: passwordRecord.passwordHash,
            mustChangePassword: true,
            active: true,
            departments: {
              create: assignedDepartmentIds.map(departmentId => ({ departmentId }))
            }
          }
        });
        await recordAudit(tx, {
          action: "User account created",
          targetId: created.id,
          actorId,
          actorRole,
          previousValue: null,
          newValue: {
            name: account.name,
            email: account.email,
            role: account.role,
            active: true,
            mustChangePassword: true,
            departmentIds: assignedDepartmentIds
          },
          approvalReference
        });
      }
    }, transactionOptions);

    console.log("\nProvisioning committed. Initial passwords (copy and deliver through an approved secure channel):");
    for (const { account, password } of passwordRecords) {
      console.log(`${account.name} | ${account.email} | ${password}`);
    }
    console.log("\nNo password hashes or database connection details were displayed.");
  } finally {
    if (stdin.isTTY && typeof stdin.setRawMode === "function") {
      stdin.setRawMode(false);
    }
    stdin.pause();
    await prisma.$disconnect();
  }
}

main().catch(error => {
  let message;
  if (error instanceof ProvisioningError) {
    message = error.message;
  } else if (error?.code) {
    message = `Provisioning failed safely (${error.name} · database error ${error.code}); no connection details were printed`;
  } else {
    message = `Provisioning failed safely (${error.name || "UnknownError"}); no sensitive details were printed`;
  }
  if (currentStage) message += ` [stage: ${currentStage}]`;
  console.error(message);
  process.exitCode = 1;
});
