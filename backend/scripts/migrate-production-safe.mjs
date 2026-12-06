import { config as loadDotenv } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PRODUCTION_PROJECT_REF = "dygdgduifizqjmyezfxi";
const TEST_PROJECT_REF = "ilhaauofrnlttjrgzedg";
const PRODUCTION_DATABASE_HOST = `db.${PRODUCTION_PROJECT_REF}.supabase.co`;
const TEST_DATABASE_HOST = `db.${TEST_PROJECT_REF}.supabase.co`;
const PRODUCTION_POOLER_USER = `postgres.${PRODUCTION_PROJECT_REF}`;
const TEST_POOLER_USER = `postgres.${TEST_PROJECT_REF}`;
const TARGET_MIGRATION = "20261205181100_add_must_change_password";
const EXPECTED_MIGRATIONS = [
  "20261201072215_init",
  "20261201072602_add_authentication",
  "20261202081000_add_voucher_sequences",
  "20261204103700_timesheet_stage_a",
  "20261205140000_unique_cashbook_references",
  TARGET_MIGRATION
];
const EXPECTED_TARGET_SQL = `ALTER TABLE "User"
ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;`;

class MigrationSafetyError extends Error {}

function assertProductionTarget(name, value) {
  if (!value) throw new MigrationSafetyError(`${name} is required`);

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new MigrationSafetyError(`${name} is not a valid PostgreSQL URL`);
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password) {
    throw new MigrationSafetyError(`${name} must be a credentialed PostgreSQL URL`);
  }

  let username;
  try {
    username = decodeURIComponent(url.username);
  } catch {
    throw new MigrationSafetyError(`${name} has an invalid database username`);
  }

  const hostname = url.hostname.toLowerCase();
  const databaseName = url.pathname.replace(/^\/+/, "").toLowerCase();
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase();
  if (!["require", "verify-ca", "verify-full"].includes(sslMode)) {
    throw new MigrationSafetyError(`${name} must explicitly require TLS`);
  }
  if (hostname === TEST_DATABASE_HOST || username === TEST_POOLER_USER) {
    throw new MigrationSafetyError(`${name} targets the dedicated test database`);
  }

  const directHost = hostname === PRODUCTION_DATABASE_HOST
    && ["postgres", PRODUCTION_POOLER_USER].includes(username);
  const poolerHost = hostname.endsWith(".pooler.supabase.com")
    && username === PRODUCTION_POOLER_USER;
  const validPort = directHost
    ? !url.port || url.port === "5432"
    : ["5432", "6543"].includes(url.port);
  if ((!directHost && !poolerHost) || !validPort || databaseName !== "postgres") {
    throw new MigrationSafetyError(`${name} does not target the approved production database`);
  }
}

function loadAndValidateEnvironment(backendDir) {
  loadDotenv({ path: resolve(backendDir, ".env") });
  if (process.env.NODE_ENV === "test") {
    throw new MigrationSafetyError("Production migrations cannot run in the test environment");
  }
  assertProductionTarget("DATABASE_URL", process.env.DATABASE_URL);
  assertProductionTarget("DIRECT_URL", process.env.DIRECT_URL);
}

async function validateLocalMigrationChain(migrationsDir) {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const localNames = entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  if (JSON.stringify(localNames) !== JSON.stringify(EXPECTED_MIGRATIONS)) {
    throw new MigrationSafetyError("The local migration chain differs from the reviewed production allowlist");
  }

  const lock = await readFile(resolve(migrationsDir, "migration_lock.toml"), "utf8");
  if (!/^\s*provider\s*=\s*"postgresql"\s*$/m.test(lock)) {
    throw new MigrationSafetyError("The Prisma migration provider is not PostgreSQL");
  }

  const targetSql = await readFile(resolve(migrationsDir, TARGET_MIGRATION, "migration.sql"), "utf8");
  if (targetSql.replace(/\r\n/g, "\n").trim() !== EXPECTED_TARGET_SQL) {
    throw new MigrationSafetyError("The password-change migration differs from the reviewed additive SQL");
  }
}

async function readMigrationHistory(prisma, migrationsDir) {
  const [migrationTable] = await prisma.$queryRaw`
    SELECT to_regclass('public."_prisma_migrations"') IS NOT NULL AS "present"
  `;
  if (!migrationTable?.present) {
    throw new MigrationSafetyError("Prisma migration history is missing; manual baseline review is required");
  }

  const rows = await prisma.$queryRaw`
    SELECT "migration_name" AS "name",
           "checksum" AS "checksum",
           "finished_at" AS "finishedAt",
           "rolled_back_at" AS "rolledBackAt"
    FROM public."_prisma_migrations"
    ORDER BY "started_at"
  `;
  const localNames = new Set(EXPECTED_MIGRATIONS);
  const applied = new Map();
  for (const row of rows) {
    if (!localNames.has(row.name)) {
      throw new MigrationSafetyError(`Unknown database migration found: ${row.name}`);
    }
    if (row.rolledBackAt || !row.finishedAt || applied.has(row.name)) {
      throw new MigrationSafetyError(`Migration history requires manual review at ${row.name}`);
    }
    const sql = await readFile(resolve(migrationsDir, row.name, "migration.sql"));
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (checksum !== row.checksum) {
      throw new MigrationSafetyError(`Migration checksum mismatch at ${row.name}`);
    }
    applied.set(row.name, row);
  }

  for (const name of EXPECTED_MIGRATIONS.slice(0, -1)) {
    if (!applied.has(name)) {
      throw new MigrationSafetyError(`Migration ${name} is outstanding; stop for manual reconciliation`);
    }
  }
  return applied;
}

async function checkPasswordChangeSchema(prisma, migrationApplied) {
  const [state] = await prisma.$queryRaw`
    SELECT to_regclass('public."User"') IS NOT NULL AS "userTablePresent",
           EXISTS (
             SELECT 1
             FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'User'
               AND column_name = 'mustChangePassword'
           ) AS "columnPresent"
  `;
  if (!state?.userTablePresent) {
    throw new MigrationSafetyError('The "User" table is missing; manual schema review is required');
  }
  if (migrationApplied && !state.columnPresent) {
    throw new MigrationSafetyError("Migration history says the password-change column exists, but it does not");
  }
  if (!migrationApplied && state.columnPresent) {
    throw new MigrationSafetyError("The password-change column exists without its migration record; manual reconciliation is required");
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !["--confirm-production", "--apply"].includes(arg))
    || !args.includes("--confirm-production")
    || new Set(args).size !== args.length) {
    throw new MigrationSafetyError(
      "Use --confirm-production for a read-only check, and add --apply only after migration review and approval"
    );
  }

  const apply = args.includes("--apply");
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new MigrationSafetyError("Production migration checks and applies require a private interactive terminal");
  }

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const backendDir = resolve(scriptDir, "..");
  const migrationsDir = resolve(backendDir, "prisma", "migrations");
  await validateLocalMigrationChain(migrationsDir);
  loadAndValidateEnvironment(backendDir);

  const prisma = new PrismaClient();
  let rl;
  try {
    const applied = await readMigrationHistory(prisma, migrationsDir);
    const targetAlreadyApplied = applied.has(TARGET_MIGRATION);
    await checkPasswordChangeSchema(prisma, targetAlreadyApplied);

    if (targetAlreadyApplied) {
      console.log(`Migration ${TARGET_MIGRATION} is already applied; no changes needed.`);
      return;
    }

    console.log(`Preflight passed. The only outstanding migration is ${TARGET_MIGRATION}.`);
    if (!apply) {
      console.log("Read-only check complete; no migrations were applied.");
      return;
    }

    rl = readline.createInterface({ input: stdin, output: stdout });
    const approvalReference = (await rl.question("Management approval/change reference: ")).trim();
    if (!approvalReference) {
      throw new MigrationSafetyError("An approval/change reference is required");
    }
    const confirmation = await rl.question(`Type APPLY ${TARGET_MIGRATION} to continue: `);
    if (confirmation !== `APPLY ${TARGET_MIGRATION}`) {
      throw new MigrationSafetyError("Confirmation did not match; no migration was applied");
    }
    rl.close();
    rl = null;

    const prismaCli = resolve(backendDir, "node_modules", "prisma", "build", "index.js");
    const result = spawnSync(process.execPath, [prismaCli, "migrate", "deploy"], {
      cwd: backendDir,
      env: process.env,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 1024 * 1024
    });
    if (result.error || result.status !== 0) {
      throw new MigrationSafetyError(
        "Prisma migration deployment failed; stop and inspect migration state through the approved procedure"
      );
    }

    const verifiedApplied = await readMigrationHistory(prisma, migrationsDir);
    if (!verifiedApplied.has(TARGET_MIGRATION)) {
      throw new MigrationSafetyError("Post-migration verification failed; stop and inspect the database state");
    }
    await checkPasswordChangeSchema(prisma, true);
    console.log(`Applied and verified only ${TARGET_MIGRATION}.`);
  } finally {
    if (rl) rl.close();
    await prisma.$disconnect();
  }
}

main().catch(error => {
  const message = error instanceof MigrationSafetyError
    ? error.message
    : error?.code
      ? `Migration preflight failed safely (database error ${error.code}); no connection details were printed`
      : "Migration procedure failed safely; inspect state through the approved procedure";
  console.error(message);
  process.exitCode = 1;
});
