import type { PrintAgent } from "@prisma/client";
import { hashToken } from "@/server/utils/password";
import { authenticatePrintAgent, isPhysicalPrinter } from "./print.service";

/** Longer than Neon’s idle suspend window, so a quiet shop can let compute sleep. */
export const PRINT_IDLE_DB_MS = 6 * 60_000;
export const PRINT_HEARTBEAT_PERSIST_MS = 6 * 60_000;

type PrinterBeat = { name: string; online: boolean; preferred?: boolean };

type AgentMemory = {
  agent: PrintAgent;
  tokenHash: string;
  printers: PrinterBeat[];
  printersKey: string;
  lastPersistAt: number;
};

const agentsByToken = new Map<string, AgentMemory>();
const agentsById = new Map<string, AgentMemory>();

let pendingWork = true;
let lastIdleDbAt = 0;
let serviceWindowActive: boolean | null = null;

export function notePrintServiceWindow(active: boolean) {
  if (serviceWindowActive === false && active) pendingWork = true;
  serviceWindowActive = active;
}

function printersKey(printers: PrinterBeat[]) {
  return printers
    .map((printer) => `${printer.name.trim()}|${printer.online ? 1 : 0}|${printer.preferred ? 1 : 0}`)
    .sort()
    .join(";");
}

function remember(agent: PrintAgent, token: string, printers?: PrinterBeat[]) {
  const tokenHash = hashToken(token);
  const previous = agentsById.get(agent.id);
  if (previous && previous.tokenHash !== tokenHash) agentsByToken.delete(previous.tokenHash);
  const memory: AgentMemory = {
    agent,
    tokenHash,
    printers: printers ?? previous?.printers ?? [],
    printersKey: printers ? printersKey(printers) : previous?.printersKey ?? "",
    lastPersistAt: previous?.lastPersistAt ?? 0,
  };
  agentsByToken.set(tokenHash, memory);
  agentsById.set(agent.id, memory);
  return memory;
}

export function markPrintWorkPending() {
  pendingWork = true;
}

export function notePrintClaimResult(result: { job: unknown; waiting?: string }) {
  if (result.job) {
    pendingWork = true;
    return;
  }
  if (result.waiting === "NO_PRINTER") {
    pendingWork = true;
    lastIdleDbAt = Date.now();
    return;
  }
  pendingWork = false;
  lastIdleDbAt = Date.now();
}

export function shouldQueryDatabaseForClaim(now = Date.now()) {
  if (pendingWork || !lastIdleDbAt) return true;
  return now - lastIdleDbAt >= PRINT_IDLE_DB_MS;
}

export function cachedPrinterReady(agentId: string) {
  const memory = agentsById.get(agentId);
  if (!memory || (!memory.printers.length && !memory.lastPersistAt)) return null;
  return memory.printers.some((printer) => printer.online && isPhysicalPrinter(printer.name));
}

export function forgetPrintAgentCache(agentId?: string) {
  if (!agentId) {
    agentsByToken.clear();
    agentsById.clear();
    return;
  }
  const memory = agentsById.get(agentId);
  if (!memory) return;
  agentsByToken.delete(memory.tokenHash);
  agentsById.delete(agentId);
}

export function resetPrintIdleState() {
  forgetPrintAgentCache();
  pendingWork = true;
  lastIdleDbAt = 0;
  serviceWindowActive = null;
}

export async function authenticatePrintAgentCached(token: string) {
  const tokenHash = hashToken(token);
  const cached = agentsByToken.get(tokenHash);
  if (cached && !cached.agent.revokedAt) return cached.agent;
  const agent = await authenticatePrintAgent(token);
  remember(agent, token);
  return agent;
}

export function rememberHeartbeat(agent: PrintAgent, token: string, printers: PrinterBeat[], now = Date.now()) {
  const previous = agentsById.get(agent.id);
  const nextKey = printersKey(printers);
  const changed = !previous || previous.printersKey !== nextKey || previous.lastPersistAt === 0;
  const memory = remember(agent, token, printers);
  const due = now - memory.lastPersistAt >= PRINT_HEARTBEAT_PERSIST_MS;
  return { persist: changed || due, memory };
}

export function markHeartbeatPersisted(agentId: string, now = Date.now()) {
  const memory = agentsById.get(agentId);
  if (memory) memory.lastPersistAt = now;
}
