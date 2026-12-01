import { readFileSync } from "node:fs";

const dash = readFileSync(new URL("../src/components/admin/AdminDashboard.tsx", import.meta.url), "utf8");
const nav = readFileSync(new URL("../src/components/admin/adminNav.ts", import.meta.url), "utf8");
const ids = [...nav.matchAll(/id: "([^"]+)"/g)].map((match) => match[1]);

let failed = 0;
for (const id of ids) {
  const chunk = nav.split(`id: "${id}"`)[1] ?? "";
  const ready = chunk.includes("ready: false") ? false : true;
  const covered = ready ? dash.includes(`"${id}"`) || dash.includes(`'${id}'`) : dash.includes("AdminPlaceholder");
  console.log(covered ? "OK" : "MISS", id, ready ? "ready" : "placeholder");
  if (!covered) failed += 1;
}
console.log("total", ids.length, "failed", failed);
if (failed) process.exitCode = 1;
