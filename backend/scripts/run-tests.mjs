import { spawn } from "node:child_process";
import { config as loadDotenv } from "dotenv";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadDotenv({ path: resolve(root, ".env.test") });

const apiBase = new URL(process.env.TEST_API_BASE);
const env = {
  ...process.env,
  PORT: apiBase.port,
  HOST: apiBase.hostname,
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  DIRECT_URL: process.env.TEST_DIRECT_URL,
  NODE_ENV: "test"
};

const server = spawn("node", ["src/server.js"], { cwd: root, env, stdio: "inherit" });

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch("http://127.0.0.1:4400/health");
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

const ready = await waitForServer();
if (!ready) {
  console.error("Server did not become ready");
  server.kill();
  process.exit(1);
}

const testProc = spawn("node", ["--test", "--test-concurrency=1", "tests/users.test.mjs"], { cwd: root, env, stdio: "inherit" });
testProc.on("exit", (code) => {
  server.kill();
  process.exit(code ?? 0);
});
