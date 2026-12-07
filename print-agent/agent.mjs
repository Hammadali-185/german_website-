import { mkdir } from "node:fs/promises";
import {
  appendLog,
  createAgentRunner,
  defaultPaths,
  loadConfig,
  runOnce,
} from "./agent-core.mjs";

async function main() {
  const { root } = defaultPaths();
  await mkdir(root, { recursive: true });
  if (process.argv.includes("--once")) {
    const config = await loadConfig();
    const result = await runOnce(config);
    await appendLog(result.worked ? "Ein Auftrag verarbeitet." : "Kein Auftrag in der Warteschlange.");
    return;
  }
  const runner = createAgentRunner();
  await runner.start();
}

const entry = process.argv[1]?.replaceAll("\\", "/");
if (entry?.endsWith("/agent.mjs")) {
  main().catch(async (error) => {
    await appendLog(error instanceof Error ? error.message : "Agent beendet.");
    process.exitCode = 1;
  });
}
