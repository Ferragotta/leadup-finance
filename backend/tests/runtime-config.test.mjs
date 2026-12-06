import { test } from "node:test";
import assert from "node:assert/strict";
import { getRuntimeConfig, isOrganizationEmail } from "../src/utils/runtime-config.js";

test("production configuration requires HTTPS origins, organization domains, database URLs, and a strong secret", () => {
  assert.throws(() => getRuntimeConfig({
    NODE_ENV: "production",
    FRONTEND_ORIGINS: "http://app.example.org",
    ALLOWED_EMAIL_DOMAINS: "example.org",
    DATABASE_URL: "postgresql://test:test@db.example.org:5432/app",
    DIRECT_URL: "postgresql://test:test@db.example.org:5432/app",
    JWT_ACCESS_SECRET: "a".repeat(32)
  }), /HTTPS origin/);

  assert.throws(() => getRuntimeConfig({
    NODE_ENV: "production",
    FRONTEND_ORIGINS: "https://app.example.org",
    DATABASE_URL: "postgresql://test:test@db.example.org:5432/app",
    DIRECT_URL: "postgresql://test:test@db.example.org:5432/app",
    JWT_ACCESS_SECRET: "a".repeat(32)
  }), /organizational domains/);

  assert.throws(() => getRuntimeConfig({
    NODE_ENV: "production",
    FRONTEND_ORIGINS: "https://app.example.org",
    ALLOWED_EMAIL_DOMAINS: "example.org",
    DATABASE_URL: "postgresql://test:test@db.example.org:5432/app",
    DIRECT_URL: "postgresql://test:test@db.example.org:5432/app",
    JWT_ACCESS_SECRET: "short"
  }), /32 bytes/);
});

test("production configuration refuses the dedicated test database", () => {
  const testUrl = "postgresql://postgres:sample@db.ilhaauofrnlttjrgzedg.supabase.co:5432/postgres";
  assert.throws(() => getRuntimeConfig({
    NODE_ENV: "production",
    FRONTEND_ORIGINS: "https://app.example.org",
    ALLOWED_EMAIL_DOMAINS: "example.org",
    DATABASE_URL: testUrl,
    DIRECT_URL: "postgresql://test:test@db.example.org:5432/app",
    JWT_ACCESS_SECRET: "a".repeat(32)
  }), /dedicated test project/);
});

test("organizational email matching is case-insensitive and exact by domain", () => {
  const domains = ["example.org"];
  assert.equal(isOrganizationEmail("person@EXAMPLE.ORG", domains), true);
  assert.equal(isOrganizationEmail("person@notexample.org", domains), false);
  assert.equal(isOrganizationEmail("person@example.org.attacker.test", domains), false);
});
