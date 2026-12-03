/** Keep the PostgREST error code available to callers while giving people a recovery message. */
export function databaseFetch(projectUrl: string): typeof fetch {
  const restUrl = `${projectUrl.replace(/\/+$/, "")}/rest/v1/`;

  return async (input, init) => {
    const response = await globalThis.fetch(input, init);
    const url = input instanceof Request ? input.url : String(input);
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
