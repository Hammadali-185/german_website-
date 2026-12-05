/** Isolated QA orders — identifiable, excluded from sales reports, safe to clean up. */

export const QA_NOTES_PREFIX = "[PB-QA]";
export const QA_IDEM_PREFIX = "pb-qa-";

export function isQaNotes(notes: string | null | undefined) {
  return Boolean(notes?.trimStart().startsWith(QA_NOTES_PREFIX));
}

export function isQaIdempotencyKey(key: string | null | undefined) {
  return Boolean(key?.startsWith(QA_IDEM_PREFIX));
}

export function isQaOrder(order: { notes?: string | null; idempotencyKey?: string | null }) {
  return isQaNotes(order.notes) || isQaIdempotencyKey(order.idempotencyKey);
}

/** Prisma/SQL filter fragment helpers for report exclusion. */
export function qaOrderSqlExclude() {
  return {
    notesPrefix: `${QA_NOTES_PREFIX}%`,
    idemPrefix: `${QA_IDEM_PREFIX}%`,
  };
}
