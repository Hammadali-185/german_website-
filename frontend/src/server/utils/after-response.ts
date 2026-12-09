import { after } from "next/server";

/**
 * Runs `task` after the HTTP response is sent (Vercel keeps the function alive for it).
 * Outside a Next.js request (scripts, tests) there is no response to wait for, so it runs inline.
 */
export async function afterResponse(task: () => Promise<unknown>) {
  try {
    after(task);
  } catch {
    await task();
  }
}
