import { readFileSync } from "node:fs";
import path from "node:path";

/** Load backend/.env into process.env without printing values. */
export function loadBackendEnv() {
  const file = path.resolve(process.cwd(), "../backend/.env");
  const text = readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (!match) continue;
    const key = match[1].trim();
    if (process.env[key] === undefined) process.env[key] = match[2].trim();
  }
  if (!process.env.DATA_DIR) process.env.DATA_DIR = "../data";
  if (!process.env.SECURE_COOKIES) process.env.SECURE_COOKIES = "false";
}
