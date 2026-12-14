/**
 * A refused customer request (migration 0558). For the web app the database returns the
 * refusal as a normal answer marked "jewelos_refused", so the refusal is kept in the security
 * events; the client's fetch hook turns it back into the error PostgREST would have sent.
 */
export type DatabaseRefusal = Readonly<{ code: string; message: string; details: null; hint: null; status: 403 | 429 }>;

/** A refusal body is small; anything longer is ordinary data and is not parsed again. */
const MAX_REFUSAL_LENGTH = 2000;

export function readDatabaseRefusal(body: string): DatabaseRefusal | null {
  if (body.length > MAX_REFUSAL_LENGTH || !body.includes("\"jewelos_refused\"")) return null;
  let value: unknown;
  try { value = JSON.parse(body); } catch { return null; }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.jewelos_refused !== true || typeof record.code !== "string" || typeof record.message !== "string") return null;
  return { code: record.code, message: record.message, details: null, hint: null, status: record.code === "53400" ? 429 : 403 };
}
