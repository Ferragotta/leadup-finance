import "../tests/test-env.mjs";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { emitKeypressEvents } from "node:readline";
import { stdin as input, stdout as output } from "node:process";

const TEST_DATABASE_NAME = "leadup-finance-test";
const TEST_ACCOUNT_NAME = "LeadUp Finance Synthetic Executive Director";
const TEST_ACCOUNT_EMAIL = "leadup-test-executive-director@leadup-finance-test.invalid";

function assertTestDatabase(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid test database URL`);
  }
  if (decodeURIComponent(url.pathname.slice(1)) !== TEST_DATABASE_NAME) {
    throw new Error(`${name} must target the dedicated ${TEST_DATABASE_NAME} database; no changes were made`);
  }
}

function assertTestEnvironment() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("The test environment guard did not set NODE_ENV=test");
  }
  if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
    || process.env.DIRECT_URL !== process.env.TEST_DIRECT_URL) {
    throw new Error("Database URLs were not loaded from the guarded test environment");
  }
  assertTestDatabase("DATABASE_URL", process.env.DATABASE_URL);
  assertTestDatabase("DIRECT_URL", process.env.DIRECT_URL);
}

function readHiddenPassword() {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("A real interactive terminal is required to enter the password securely");
  }

  emitKeypressEvents(input);
  output.write("Test Executive Director password (12–128 characters; input hidden): ");
  input.setRawMode(true);
  input.resume();

  return new Promise((resolve, reject) => {
    let password = "";
    let finished = false;

    const cleanup = () => {
      if (finished) return;
      finished = true;
      input.off("keypress", onKeypress);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
    };

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && (key.name === "c" || key.name === "d")) {
        cleanup();
        reject(new Error("Password entry cancelled"));
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        cleanup();
        resolve(password);
        return;
      }
      if (key.name === "backspace") {
        password = Array.from(password).slice(0, -1).join("");
        return;
      }
      if (character && !key.ctrl && character !== "\u0000" && character !== "\u007f") {
        password += character;
      }
    };

    input.on("keypress", onKeypress);
  });
}

async function main() {
  assertTestEnvironment();
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({
      where: { email: TEST_ACCOUNT_EMAIL },
      select: { id: true }
    });
    if (existing) {
      throw new Error("The synthetic test account already exists; no records were changed");
    }

    const password = await readHiddenPassword();
    if (password.length < 12 || password.length > 128) {
      throw new Error("Password must be between 12 and 128 characters; no records were created");
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await prisma.user.create({
      data: {
        name: TEST_ACCOUNT_NAME,
        email: TEST_ACCOUNT_EMAIL,
        passwordHash,
        role: "Executive Director",
        mustChangePassword: true,
        active: true
      }
    });
    console.log(`Created synthetic test account: ${TEST_ACCOUNT_EMAIL}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(`Test account setup failed: ${error.message}`);
  process.exitCode = 1;
});
