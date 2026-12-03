type DatabaseReadResult = { error: { code?: string; message?: string } | null };

export function isInterruptedRead(error: unknown): boolean {
  const details = error instanceof Error && error.cause ? error.cause : error;
  if (typeof details !== "object" || details === null || !("message" in details) || typeof details.message !== "string") return false;
  const code = "code" in details ? details.code : undefined;
  if (code === "57014") return /timeout|took too long/i.test(details.message);
  return !code && /failed to fetch|load failed|networkerror|gateway|connection timed out|cloudflare|error code:\s*(?:520|522|524)\b/i.test(details.message);
}

/** Retry once after a short pause, only for a read interrupted by the database or gateway. */
export async function retryInterruptedRead<T extends DatabaseReadResult>(read: () => PromiseLike<T>): Promise<T> {
  const result = await read();
  if (!isInterruptedRead(result.error)) return result;
  await new Promise<void>((resolve) => setTimeout(resolve, 500));
  return read();
}
