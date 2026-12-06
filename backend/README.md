# LeadUp Finance Backend

## Setup
1. Copy `.env.example` to `.env` and fill in Supabase credentials and JWT secret.
2. `npm install`
3. `npx prisma generate`
4. `npx prisma migrate dev`

## Account provisioning
`npm run provision` is a legacy utility. Do not use it for production accounts or include it in a deployment workflow.

The production-only `scripts/provision-production-accounts.mjs` is a separate, manually authorized operation. It is not called by Render, Vercel, or the migration command. Run it only after the backend release and password-change migration are ready, with an approval reference and an authenticated, active Executive Director who is not in the provisioning roster. It requires the exact production database target and a private interactive terminal. The script aborts if these checks fail. Never run it in CI or a recorded terminal.

Never commit `.env`. Initial passwords are generated only when that separate script is explicitly run.

## Create the synthetic test Executive Director
After reviewing the script, run `npm run provision:test-ed` from `backend/` to create the single synthetic account `leadup-test-executive-director@leadup-finance-test.invalid`. The script imports `tests/test-env.mjs` before creating PrismaClient, and also requires both guarded URLs to target the exact `leadup-finance-test` database. It refuses to modify an existing account and requires an interactive terminal so the Argon2id password entry remains hidden. The password is never hardcoded or printed.

The current `backend/.env.test` URLs point to a database named `postgres`, so this script will safely refuse to run until those private test URLs target the dedicated `leadup-finance-test` database. Do not change production configuration or use production credentials. This script does not create that database.

## Tests
Backend integration tests use only the dedicated Supabase test project (`ilhaauofrnlttjrgzedg`). They explicitly reject the production project (`dygdgduifizqjmyezfxi`), local databases, unknown hosts, and pooler URLs whose username does not identify the test project. The direct database hostname must match the test project exactly. Validation runs before PrismaClient is initialized.

1. Create a private `backend/.env.test` file; do not edit `.env` or commit this file. Set `TEST_DATABASE_URL` and `TEST_DIRECT_URL` to the dedicated test project's database URLs, `TEST_API_BASE` to `http://127.0.0.1:4400`, and `JWT_ACCESS_SECRET` to a test-only secret. Enter database credentials only in this local file or a private environment-variable store. For a pooler URL, its username must identify the test project ref.
2. Apply the checked-in migrations to the test project only when you are ready: `npm run prisma:migrate:test`. This command loads and validates the test environment before invoking `prisma migrate deploy`; it does not use the normal `.env` database variables.
3. In one terminal, start the dedicated API server with `npm run test:server`. It validates the test database configuration before loading `src/server.js` and listens only on `127.0.0.1:4400`, leaving the development server's port 4000 untouched.
4. In a second terminal, run `npm test`. The runner preloads the same validation before discovering tests. Stop the test server with Ctrl+C when finished.

Tests create and clean up run-specific fixtures in the dedicated test database. Voucher-sequence test rows are allocated under a transaction-scoped lock and rolled back; voucher API tests leave the current-year counter intact rather than deleting or rewinding shared sequence state. Keep the test project exclusive to test activity; the suite includes checks against shared database state and is not designed to run against production or a shared live dataset.

## Voucher numbering migration
The migration `prisma/migrations/20261202081000_add_voucher_sequences/migration.sql` creates the yearly voucher counter and initializes it from existing `PV-YYYY-XXXX` voucher IDs. Do not assume it has been applied; confirm its status in the target migration history before any production change.

## Start
`npm start` (or `npm run dev`). `GET /health` checks database readiness and returns only generic status details; `GET /db-check` is retained as a generic connectivity check.

## Production deployment preparation

Render uses the checked-in `render.yaml`: the service root is `backend`, the build generates Prisma Client, the start command is `npm start`, and `/health` is the readiness endpoint. The build does not run database migrations. Keep the Render service's `DATABASE_URL` set to the Supabase pooled connection and `DIRECT_URL` to the direct connection used by Prisma migrations.

Configure these environment-variable names in Render's private settings:

- `DATABASE_URL`
- `DIRECT_URL`
- `JWT_ACCESS_SECRET`
- `FRONTEND_ORIGINS`
- `ALLOWED_EMAIL_DOMAINS`
- `AUTH_COOKIE_SAME_SITE`

Render supplies `PORT`; set `NODE_ENV` to `production`. Production startup fails closed if the database URLs, a 32-byte JWT secret, HTTPS frontend origins, or organizational email domains are missing or invalid. Configure a custom frontend/API domain under the same registrable domain where possible. `SameSite=None` is used by default in production for cross-origin refresh cookies, but browsers may block third-party cookies on default Vercel/Render hostnames; custom domains and an appropriate `AUTH_COOKIE_SAME_SITE` setting should be agreed before launch.

`COOKIE_DOMAIN` is optional and should be configured only if required by the approved custom-domain cookie setup. `ENABLE_PAYMENT_CONFIRMATION` is declared in `render.yaml`; keep the feature disabled until management approves its use.

The Vercel project builds from the repository root using `vercel.json`. Configure `VITE_API_URL` in Vercel's environment settings; production builds fail if it is missing. This public URL is bundled into the frontend and must not contain credentials.

### Production migration procedure

Render build and start do not run migrations. `npm run prisma:migrate:deploy` is routed through `scripts/migrate-production-safe.mjs`:

1. Review the target and complete an approved backup/rehearsal. The read-only status command still connects to the configured production database:
   `npm run prisma:migrate:deploy -- --confirm-production`
2. The checker verifies the exact production target, TLS, PostgreSQL provider, local migration allowlist, migration checksums, `_prisma_migrations` history, and the `User` table/column preconditions. It permits the password-change migration only when every earlier migration is recorded as successfully applied and it is the sole outstanding migration.
3. If any earlier migration is pending, failed, unknown, checksum-mismatched, or requires reconciliation, the checker stops without applying migrations. Do not mark migrations applied or bypass the check without a separately approved schema-baselining/reconciliation procedure.
4. Only after reviewing a passing check and obtaining change approval, run:
   `npm run prisma:migrate:deploy -- --confirm-production --apply`
   The command requires an approval reference and typed confirmation. It invokes Prisma deploy only after proving the password-change migration is the only pending migration, then verifies the result.
5. Apply the migration before deploying backend code that reads `mustChangePassword`. Deploy the Render and Vercel releases only after the migration succeeds.

The migration `20261205181100_add_must_change_password` adds `mustChangePassword` with a default of false, preserving existing account state. The earlier authentication migration adds a required `passwordHash` without a default, the initial migration assumes empty tables, and the cashbook uniqueness migration stops on duplicates. If the checker finds any of these earlier migrations outstanding, stop for manual reconciliation; it will not apply the historical chain automatically.

The production provisioning script remains separate from deployment and migration. It must not be executed as part of Render build/start or Vercel deployment. Account provisioning requires its own management authorization after the password-change migration and application release are deployed.

Voucher payment confirmation is disabled unless `ENABLE_PAYMENT_CONFIRMATION=true`. It records an already-completed external payment; it does not initiate a bank transfer. The current implementation permits the Executive Director to record payments, treats `Receipt` as an inflow and `Payment` as an outflow, and fails closed on unknown or non-positive cashbook entries. Management must confirm those rules and reconcile existing cashbook data before enabling the feature.

The existing authentication migration adds a required `passwordHash` column without a default, and the initial migration assumes the tables do not already exist. Either can fail against a database with pre-existing users/schema. Production migration history and data have not been inspected; verify `_prisma_migrations` and the target schema through the approved change process before applying anything. The new cashbook uniqueness migration intentionally aborts if duplicate non-null external references or voucher links exist; reconcile those rows before deployment rather than bypassing the preflight.

Cashbook currently supports opening balances, reading persisted entries, and payment outflows only. In-app receipt entry, report generation, and department/project administration are not implemented; those demo screens are not exposed as working modules.
