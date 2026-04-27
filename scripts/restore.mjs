import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const inputPath = args.find((arg) => !arg.startsWith("--"));
if (!inputPath || !existsSync(inputPath)) {
  console.error("Usage: npm run ops:restore -- [--check] <backup.sql>");
  process.exit(2);
}

const database = process.env.POSTGRES_DB ?? "enterprise_agent";
const user = process.env.POSTGRES_USER ?? "agent";
const target = { database, user, composeService: "postgres" };

if (checkOnly) {
  console.log(JSON.stringify({ ok: true, mode: "check", backup: inputPath, bytes: statSync(inputPath).size, target }));
  process.exit(0);
}

if (process.env.CONFIRM_RESTORE !== "I_UNDERSTAND_THIS_OVERWRITES_DATABASE") {
  console.error("Refusing to restore without CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE. Run with --check first.");
  process.exit(3);
}

const restore = spawn("docker", ["compose", "exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1", "-U", user, database], {
  stdio: ["pipe", "inherit", "inherit"]
});
const input = createReadStream(inputPath);
restore.stdin.on("error", (error) => {
  if (error.code !== "EPIPE") console.error(error);
});
input.on("error", (error) => {
  console.error(error);
  restore.kill();
});
input.pipe(restore.stdin);
restore.on("exit", (code) => {
  if (code !== 0) process.exit(code ?? 1);
  console.log(JSON.stringify({ ok: true, mode: "restore", restored: inputPath, target }));
});
