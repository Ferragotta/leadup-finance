import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const prisma = new PrismaClient();
const rl = readline.createInterface({ input, output });

const roles = ["Employee", "Director", "Executive Director"];
const departments = ["Administration", "Programmes", "Finance", "ICT", "Monitoring & Evaluation"];

async function prompt(q) { return (await rl.question(q)).trim(); }

async function ensureDepartments() {
  for (const name of departments) {
    await prisma.department.upsert({ where: { name }, update: {}, create: { name } });
  }
}

async function provision() {
  await ensureDepartments();
  const allDepts = await prisma.department.findMany();
  const byName = Object.fromEntries(allDepts.map(d => [d.name, d.id]));

  const count = await prompt("How many accounts to provision? ");
  const n = parseInt(count, 10);
  if (!Number.isInteger(n) || n < 1) { console.error("Invalid count"); process.exit(1); }

  for (let i = 0; i < n; i++) {
    console.log(`\n--- Account ${i + 1} of ${n} ---`);
    const name = await prompt("Full name: ");
    const email = (await prompt("Company email: ")).toLowerCase();
    if (!name || !email) { console.error("Name and email required"); i--; continue; }
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) { console.error("Email already exists"); i--; continue; }

    console.log("Roles: " + roles.map((r, idx) => `${idx + 1}. ${r}`).join("  "));
    const roleIdx = parseInt(await prompt("Select role number: "), 10) - 1;
    const role = roles[roleIdx];
    if (!role) { console.error("Invalid role"); i--; continue; }
    if (role === "Director" && (await prompt("Confirm Director (not Executive Director) [y/N]: ")).toLowerCase() !== "y") { i--; continue; }

    let assigned = [];
    if (role === "Director" || role === "Employee") {
      console.log("Departments: " + departments.map((d, idx) => `${idx + 1}. ${d}`).join("  "));
      const sel = await prompt("Select departments (comma-separated numbers): ");
      assigned = sel.split(",").map(s => departments[parseInt(s.trim(), 10) - 1]).filter(Boolean);
      if (role === "Employee" && assigned.length !== 1) { console.error("Employee must have exactly one department"); i--; continue; }
      if (role === "Director" && assigned.length === 0) { console.error("Director must have at least one department"); i--; continue; }
    }

    const password = await prompt("Initial password (min 12 chars): ");
    if (password.length < 12) { console.error("Password too short"); i--; continue; }

    const hash = await argon2.hash(password, { type: argon2.argon2id });
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email, passwordHash: hash, role, mustChangePassword: true, active: true }
      });
      for (const d of assigned) {
        await tx.userDepartment.create({ data: { userId: user.id, departmentId: byName[d] } });
      }
    });
    console.log(`Created account: ${email} (${role})`);
  }

  await prisma.$disconnect();
  rl.close();
}

provision().catch(e => { console.error(e); process.exit(1); });
