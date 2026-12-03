/** Resolve shared JSON data without requiring DATABASE_URL (legal pages, etc.). */
export function getDataDir() {
  const raw = process.env.DATA_DIR?.trim();
  return raw && raw.length > 0 ? raw : "../data";
}
