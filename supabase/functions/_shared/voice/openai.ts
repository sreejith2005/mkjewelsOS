/**
 * One OpenAI request with an exact, safe reason when it fails.
 *
 * Shared by the voice paths (Tasks voice, Ask Kiara voice). A failure is
 * classified from the HTTP status and OpenAI's own `error.code` / `error.type`
 * fields only. Those are fixed identifiers such as `insufficient_quota`; the
 * provider's free-text `error.message` is never read, logged or returned,
 * because it can echo the request or part of the API key.
 */

export type OpenAiStep = "transcribe" | "understand";

export type OpenAiFailureReason =
  | "openai_key_invalid"
  | "openai_no_credit"
  | "openai_busy"
  | "openai_region"
  | "openai_forbidden"
  | "openai_model_missing"
  | "openai_audio_rejected"
  | "openai_request_rejected"
  | "openai_down"
  | "openai_unreachable"
  | "openai_error";

export type OpenAiFailure = Readonly<{
  reason: OpenAiFailureReason;
  message: string;
  /** A second attempt can succeed (rate limit, provider outage, network). */
  retryable: boolean;
}>;

/** A failure with an HTTP status, a stable reason, and a message safe to show. */
export class OpenAiRequestError extends Error {
  constructor(readonly status: number, message: string, readonly reason: OpenAiFailureReason) {
    super(message);
    this.name = "OpenAiRequestError";
  }
}

const SAFE_IDENTIFIER = /^[a-z0-9_.-]{1,64}$/;

function identifier(value: unknown): string | null {
  return typeof value === "string" && SAFE_IDENTIFIER.test(value) ? value : null;
}

/** Reads only OpenAI's error identifiers from a failed response. */
export async function openAiErrorIdentifiers(response: Response): Promise<{ code: string | null; type: string | null }> {
  try {
    const body = await response.json() as { error?: { code?: unknown; type?: unknown } };
    return { code: identifier(body.error?.code), type: identifier(body.error?.type) };
  } catch {
    return { code: null, type: null };
  }
}

const STEP_WORDS: Record<OpenAiStep, string> = {
  transcribe: "turning your voice into text",
  understand: "reading the task from your words",
};

const NO_CREDIT_CODES = new Set(["insufficient_quota", "billing_hard_limit_reached", "billing_not_active"]);

/** Turns a failed OpenAI answer into the exact reason a person can act on. */
export function describeOpenAiFailure(
  failure: Readonly<{ status: number; code: string | null; type: string | null }>,
  context: Readonly<{ step: OpenAiStep; model: string }>,
): OpenAiFailure {
  const { status, code, type } = failure;
  const step = STEP_WORDS[context.step];
  if (status === 401 || code === "invalid_api_key") {
    return { reason: "openai_key_invalid", retryable: false, message: "OpenAI did not accept the server's API key, so voice cannot be used. An admin needs to put a valid key in the Supabase secret OPENAI_API_KEY." };
  }
  if ((code !== null && NO_CREDIT_CODES.has(code)) || (type !== null && NO_CREDIT_CODES.has(type))) {
    return { reason: "openai_no_credit", retryable: false, message: "The OpenAI account has no credit left, so voice cannot be used. An admin needs to add credit at platform.openai.com (Settings > Billing)." };
  }
  if (status === 429) {
    return { reason: "openai_busy", retryable: true, message: "OpenAI is receiving too many requests right now. Wait a minute and try again." };
  }
  if (code === "unsupported_country_region_territory") {
    return { reason: "openai_region", retryable: false, message: "OpenAI refused the request because of the server's region. An admin needs to check the OpenAI account." };
  }
  if (status === 404 || code === "model_not_found") {
    return { reason: "openai_model_missing", retryable: false, message: `The OpenAI model "${context.model}" does not exist or this API key cannot use it. An admin needs to allow it in the OpenAI project.` };
  }
  if (status === 403) {
    return { reason: "openai_forbidden", retryable: false, message: `The OpenAI API key is not allowed to use the model "${context.model}". An admin needs to allow it in the OpenAI project.` };
  }
  if (context.step === "transcribe" && (status === 400 || status === 413 || status === 415)) {
    return { reason: "openai_audio_rejected", retryable: false, message: "OpenAI could not read this recording. Record it again, or use Type instead." };
  }
  if (status === 400) {
    return { reason: "openai_request_rejected", retryable: false, message: `OpenAI rejected the request while ${step} (error 400). Try again, or use Type instead.` };
  }
  if (status >= 500) {
    return { reason: "openai_down", retryable: true, message: `OpenAI had a problem while ${step} (error ${status}). Try again in a few minutes.` };
  }
  return { reason: "openai_error", retryable: false, message: `OpenAI returned error ${status} while ${step}. Try again, or use Type instead.` };
}

const UNREACHABLE: OpenAiFailure = {
  reason: "openai_unreachable",
  retryable: true,
  message: "The server could not reach OpenAI. Try again in a minute.",
};

export type OpenAiRequestOptions = Readonly<{
  step: OpenAiStep;
  model: string;
  fetch?: typeof fetch;
  /** Extra attempts after a retryable failure. Default 1. */
  retries?: number;
  /** Test seam for the pause between attempts. */
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}>;

const RETRY_DELAY_MS = 800;

/**
 * Sends the request and returns the successful response. A retryable failure
 * (rate limit, provider outage, network) is tried once more; anything else
 * throws an OpenAiRequestError with the exact reason.
 */
export async function requestOpenAi(url: string, init: RequestInit, options: OpenAiRequestOptions): Promise<Response> {
  const send = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.error(line));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const attempts = 1 + Math.max(0, options.retries ?? 1);
  let failure: OpenAiFailure = UNREACHABLE;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response: Response;
    try {
      response = await send(url, init);
    } catch {
      failure = UNREACHABLE;
      log(JSON.stringify({ event: "openai_failed", step: options.step, model: options.model, status: null, code: null, type: null, reason: failure.reason, attempt }));
      if (attempt < attempts) await sleep(RETRY_DELAY_MS);
      continue;
    }
    if (response.ok) return response;
    const ids = await openAiErrorIdentifiers(response);
    failure = describeOpenAiFailure({ status: response.status, ...ids }, options);
    // Status and identifiers only: never the provider's free text.
    log(JSON.stringify({ event: "openai_failed", step: options.step, model: options.model, status: response.status, code: ids.code, type: ids.type, reason: failure.reason, attempt }));
    if (!failure.retryable) break;
    if (attempt < attempts) await sleep(RETRY_DELAY_MS);
  }
  throw new OpenAiRequestError(502, failure.message, failure.reason);
}
