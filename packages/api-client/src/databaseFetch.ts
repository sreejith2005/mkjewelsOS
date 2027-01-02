import { readDatabaseRefusal } from "@jewelos/core";

/**
 * The answers to a session renewal that say the sign-in itself is over. After any other refusal (too many requests, a busy
 * sign-in service, an office network's block page) the saved sign-in is still good.
 */
const SIGN_IN_OVER = new Set(["refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired",
  "user_not_found", "user_banned", "bad_jwt", "validation_failed", "bad_json"]);

/** Keep the PostgREST error code available to callers while giving people a recovery message. */
export function databaseFetch(projectUrl: string): typeof fetch {
  const root = projectUrl.replace(/\/+$/, "");
  const restUrl = `${root}/rest/v1/`;
  const renewUrl = `${root}/auth/v1/token?grant_type=refresh_token`;

  return async (input, init) => {
    const response = await globalThis.fetch(input, init);
    const url = input instanceof Request ? input.url : String(input);
    if (response.status === 200 && url.startsWith(`${restUrl}rpc/`)) return refusedAsError(response);
    if (response.status >= 400 && response.status < 500 && url.startsWith(renewUrl)) return keepSignIn(response);
    if (response.status !== 500 || !url.startsWith(restUrl)) return response;

    const error: unknown = await response.clone().json().catch(() => null);
    if (
      typeof error !== "object" || error === null ||
      !("code" in error) || error.code !== "57014" ||
      !("message" in error) || typeof error.message !== "string" ||
      !/statement timeout/i.test(error.message)
    ) return response;

    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    const body = JSON.stringify({
      ...error,
      message: "The request took too long. Please try again in a moment.",
    });
    return new Response(body, { headers, status: response.status, statusText: response.statusText });
  };
}

/** supabase-js deletes the saved sign-in after any refused renewal below 500; as 503 it keeps it and tries again. */
async function keepSignIn(response: Response): Promise<Response> {
  const error: unknown = await response.clone().json().catch(() => null);
  const body = typeof error === "object" && error !== null ? error as Record<string, unknown> : {};
  // GoTrue names the reason `code`, or `error_code` beside the numeric status.
  const over = [body.code, body.error_code].some((code) => typeof code === "string" && SIGN_IN_OVER.has(code));
  return over ? response : new Response(JSON.stringify({ message: "The sign-in could not be renewed now." }), { headers: { "content-type": "application/json" }, status: 503 });
}

/** A customer request the database refused and logged (migration 0558) becomes the error again. */
async function refusedAsError(response: Response): Promise<Response> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > 2000) return response;
  const refusal = readDatabaseRefusal(await response.clone().text().catch(() => ""));
  if (!refusal) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  const { status, ...error } = refusal;
  return new Response(JSON.stringify(error), { headers, status, statusText: status === 429 ? "Too Many Requests" : "Forbidden" });
}
