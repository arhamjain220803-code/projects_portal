/**
 * Create portal logins in bulk.
 *
 *   npm run users:import -- path/to/users.csv
 *
 * CSV columns (header row required): name,email,role
 *   role: Admin | Project Team | Finance | Management   (or ADMIN, PROJECT_TEAM, FINANCE, MANAGEMENT)
 *
 * Each new user gets a random temporary password and must choose their own at first sign-in.
 * Existing emails are skipped (not changed). The temporary passwords are written to
 * credentials-<date>.csv next to the input file: send each person theirs privately, then delete the file.
 */
import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const ROLE_ALIASES: Record<string, string> = {
  admin: "ADMIN",
  "project team": "PROJECT_TEAM",
  project_team: "PROJECT_TEAM",
  project: "PROJECT_TEAM",
  finance: "FINANCE",
  "finance team": "FINANCE",
  management: "MANAGEMENT",
};

// No look-alike characters (0/O, 1/l/I), so passwords can be read out or typed reliably.
const CHARS = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
function tempPassword(): string {
  for (;;) {
    const pw = Array.from({ length: 12 }, () => CHARS[randomInt(CHARS.length)]).join("");
    if (/[a-z]/i.test(pw) && /\d/.test(pw)) return pw;
  }
}

function parseCsv(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: npm run users:import -- path/to/users.csv");
  const rows = parseCsv(fs.readFileSync(file, "utf8"));
  const header = rows.shift()?.map((h) => h.toLowerCase());
  const col = (n: string) => header?.indexOf(n) ?? -1;
  if (col("name") < 0 || col("email") < 0 || col("role") < 0) throw new Error("The CSV needs a header row: name,email,role");

  const prisma = new PrismaClient();
  const created: string[][] = [["name", "email", "role", "temporary_password"]];
  const problems: string[] = [];
  try {
    for (const [i, r] of rows.entries()) {
      const name = r[col("name")];
      const email = (r[col("email")] ?? "").toLowerCase();
      const role = ROLE_ALIASES[(r[col("role")] ?? "").toLowerCase()] ?? (r[col("role")] ?? "").toUpperCase();
      const line = `row ${i + 2} (${email || "no email"})`;
      if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { problems.push(`${line}: missing name or invalid email`); continue; }
      if (!["ADMIN", "PROJECT_TEAM", "FINANCE", "MANAGEMENT"].includes(role)) { problems.push(`${line}: unknown role "${r[col("role")]}"`); continue; }
      if (await prisma.user.findUnique({ where: { email } })) { problems.push(`${line}: already exists - skipped`); continue; }
      const pw = tempPassword();
      const u = await prisma.user.create({ data: { name, email, role, passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: true } });
      await prisma.auditLog.create({ data: { userId: null, action: "USER_CREATED", entityType: "USER", entityId: u.id, after: JSON.stringify({ name, email, role, source: "import-users" }) } });
      created.push([name, email, role, pw]);
    }
  } finally {
    await prisma.$disconnect();
  }

  if (created.length > 1) {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const out = path.join(path.dirname(path.resolve(file)), `credentials-${stamp}.csv`);
    fs.writeFileSync(out, created.map((r) => r.join(",")).join("\n") + "\n", { mode: 0o600 });
    console.log(`Created ${created.length - 1} user(s). Temporary passwords: ${out}`);
    console.log("Send each person their own password privately, then delete that file.");
  } else console.log("No users created.");
  for (const p of problems) console.log("  - " + p);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
