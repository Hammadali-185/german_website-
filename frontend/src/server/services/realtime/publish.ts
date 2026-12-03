/**
 * Socket.IO outbox drain is not used on Vercel.
 * Order/payment writers may still insert RealtimeOutbox rows for rollback compatibility;
 * clients synchronize via timestamp polling instead.
 */
export function schedulePublish() {
  // no-op
}

export async function publishPending() {
  // no-op
}
