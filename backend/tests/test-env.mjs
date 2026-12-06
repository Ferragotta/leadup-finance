import { config as loadDotenv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_PROJECT_REF = "ilhaauofrnlttjrgzedg";
const PRODUCTION_PROJECT_REF = "dygdgduifizqjmyezfxi";
const TEST_DATABASE_HOST = `db.${TEST_PROJECT_REF}.supabase.co`;
const PRODUCTION_DATABASE_HOST = `db.${PRODUCTION_PROJECT_REF}.supabase.co`;
const testEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), "../.env.test");

loadDotenv({ path: testEnvPath });

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required ${name}; configure the dedicated test environment in backend/.env.test`);
  }
  return value;
}

function parseDatabaseUrl(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid PostgreSQL connection URL`);
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(`${name} must use PostgreSQL`);
  }
  if (!url.username || !url.password) {
    throw new Error(`${name} must include database credentials`);
  }

  return url;
}

function validateDatabaseUrl(name, value) {
  const url = parseDatabaseUrl(name, value);
  const hostname = url.hostname.toLowerCase();

  if (hostname === PRODUCTION_DATABASE_HOST) {
    throw new Error(`${name} targets the production Supabase project; tests may only use the dedicated test project`);
  }
  if (hostname === TEST_DATABASE_HOST) return;

  const isSupabasePooler = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.pooler\.supabase\.com$/.test(hostname);
  if (isSupabasePooler) {
    let username;
    try {
      username = decodeURIComponent(url.username);
    } catch {
      throw new Error(`${name} has an invalid database username`);
    }

    if (username === `postgres.${PRODUCTION_PROJECT_REF}`) {
      throw new Error(`${name} identifies the production Supabase project; tests may only use the dedicated test project`);
    }
    if (username !== `postgres.${TEST_PROJECT_REF}`) {
      throw new Error(`${name} pooler username must identify the dedicated test Supabase project`);
    }
    return;
  }

  throw new Error(`${name} must use the dedicated test project's exact database hostname or a Supabase pooler hostname`);
}

const databaseUrl = required("TEST_DATABASE_URL");
const directUrl = required("TEST_DIRECT_URL");
const testApiBase = required("TEST_API_BASE");

validateDatabaseUrl("TEST_DATABASE_URL", databaseUrl);
validateDatabaseUrl("TEST_DIRECT_URL", directUrl);

let apiBase;
try {
  apiBase = new URL(testApiBase);
} catch {
  throw new Error("TEST_API_BASE must be a valid local test-server URL");
}

if (apiBase.protocol !== "http:" || apiBase.hostname !== "127.0.0.1") {
  throw new Error("TEST_API_BASE must use HTTP and the dedicated 127.0.0.1 test-server address");
}
if (apiBase.port !== "4400") {
  throw new Error("TEST_API_BASE must use the dedicated test-server port 4400");
}
if (apiBase.username || apiBase.password || apiBase.search || apiBase.hash || apiBase.pathname !== "/") {
  throw new Error("TEST_API_BASE must be a plain local server origin");
}

process.env.DATABASE_URL = databaseUrl;
process.env.DIRECT_URL = directUrl;
process.env.TEST_API_BASE = apiBase.origin;
process.env.PORT = apiBase.port;
process.env.HOST = apiBase.hostname;
process.env.NODE_ENV = "test";
process.env.ENABLE_PAYMENT_CONFIRMATION = "true";
