import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";

const env = { ...process.env, AGENT_API_BASE_URL: process.env.AGENT_API_BASE_URL ?? "http://localhost:3001" };
const execFile = promisify(execFileCallback);

async function cli(args) {
  const { stdout } = await execFile("npm", ["run", "cli", "--", ...args], { env });
  const jsonStart = stdout.indexOf("{");
  if (jsonStart === -1) throw new Error(`CLI output did not contain JSON: ${stdout}`);
  return JSON.parse(stdout.slice(jsonStart));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  console.log("CLI smoke test through API Server");
  const health = await cli(["health"]);
  assert(health.ok === true, "CLI health failed");
  const opsHealth = await cli(["ops", "health"]);
  assert(opsHealth.ok === true, "CLI ops health failed");
  const opsMetrics = await cli(["ops", "metrics"]);
  assert(opsMetrics.api && opsMetrics.runtime, "CLI ops metrics failed");

  const session = await cli(["session", "create", "CLI smoke session"]);
  assert(session.id, "CLI session create failed");

  const memories = await cli(["memory", "list", "--scope", "session", "--type", "episodic"]);
  assert(Array.isArray(memories.memories), "CLI memory list failed");

  const skills = await cli(["skill", "list"]);
  assert(skills.skills.length >= 1, "CLI skill list failed");

  const providerConfig = await cli(["providers", "config", "openai", "--model", "gpt-cli-smoke", "--api-key", "sk-cli-smoke"]);
  assert(String(providerConfig.secret).startsWith("encrypted:"), "CLI provider config did not mask encrypted secret");
  const providerHealth = await cli(["providers", "health"]);
  assert(providerHealth.providers.some((provider) => provider.provider === "openai"), "CLI provider health failed");
  const providerStats = await cli(["providers", "stats"]);
  assert(Array.isArray(providerStats.providers), "CLI provider stats failed");

  const skillDetail = await cli(["skill", "show", skills.skills[0].id]);
  assert(skillDetail.versions.length >= 1, "CLI skill show failed");
  const skillDiff = await cli(["skill", "diff", skills.skills[0].id, String(skillDetail.versions[0].version)]);
  assert(skillDiff.diff, "CLI skill diff failed");

  const audit = await cli(["audit", "--format", "csv"]);
  assert(audit.format === "csv", "CLI audit CSV failed");

  console.log("CLI smoke test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
