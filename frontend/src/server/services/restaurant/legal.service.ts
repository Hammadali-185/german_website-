import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { hideToniName } from "@/lib/shop-name";
import { getDataDir } from "@/server/db/data-dir";
import { HttpError } from "@/server/utils/http";

async function readJson<T>(name: string): Promise<T> {
  const candidates = [
    path.resolve(process.cwd(), getDataDir(), name),
    path.resolve(process.cwd(), "data", name),
    path.resolve(process.cwd(), "..", "data", name),
  ];
  for (const file of candidates) {
    try {
      await access(file);
      return JSON.parse(await readFile(file, "utf8")) as T;
    } catch {
      continue;
    }
  }
  throw new Error(`ENOENT: no such file or directory, open '${candidates[0]}'`);
}

export function cleanLegalContent(heading: string, content: string) {
  const withoutFooter = content.split(/Mein Konto/i)[0] ?? content;
  const first = withoutFooter.indexOf(heading);
  const second = first >= 0 ? withoutFooter.indexOf(heading, first + heading.length) : -1;
  const sliced = (second >= 0 ? withoutFooter.slice(second) : first >= 0 ? withoutFooter.slice(first) : withoutFooter).trim();
  return hideToniName(sliced.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n"));
}

/** File-backed legal copy — no Prisma / DATABASE_URL. */
export async function getLegal(page: "impressum" | "agb" | "datenschutz" | "allergene") {
  const legal = await readJson<Record<string, { heading: string; content: string; sourceUrl: string }>>(
    "legal-information.json",
  );
  const entry = legal[page];
  if (!entry) throw new HttpError(404, "Seite nicht gefunden.", "NOT_FOUND");
  return { ...entry, content: cleanLegalContent(entry.heading, entry.content) };
}
