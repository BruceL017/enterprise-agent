import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const database = process.env.POSTGRES_DB ?? "enterprise_agent";
const user = process.env.POSTGRES_USER ?? "agent";
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputPath = resolve(process.argv[2] ?? `backups/enterprise-agent-${stamp}.sql`);
mkdirSync(resolve(outputPath, ".."), { recursive: true });

const dump = spawn("docker", ["compose", "exec", "-T", "postgres", "pg_dump", "--clean", "--if-exists", "-U", user, database], {
  stdio: ["ignore", "pipe", "inherit"]
});
dump.stdout.pipe(createWriteStream(outputPath));
dump.on("exit", (code) => {
  if (code !== 0) process.exit(code ?? 1);
  console.log(JSON.stringify({ ok: true, backup: outputPath }));
});
