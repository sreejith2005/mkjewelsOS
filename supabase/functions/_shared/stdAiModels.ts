import Anthropic from "@anthropic-ai/sdk";

/**
 * The two providers customer data clean-up uses (customer-std-ai and
 * customer-std-ai-worker). Only spellings and the field's values are sent;
 * keys stay in the Edge runtime.
 *
 * A failed call throws StdAiProviderError with what kind of failure it was
 * (migration 0473), so the worker can react: out of credit, a refused key or
 * model -> stop asking that provider until the owner resumes; too many
 * requests or busy -> wait; prompt too long -> smaller batches.
 */
export type StdAiReply = Readonly<{ text: string; provider: string; model: string; inputTokens: number; outputTokens: number }>;
export type StdAiModel = Readonly<{ name: string; provider: string; complete(system: string, user: string, timeoutMs: number): Promise<StdAiReply> }>;

export type StdAiFailureKind = "credit" | "key" | "model" | "rate" | "busy" | "too_long" | "other";

export class StdAiProviderError extends Error {
  constructor(readonly provider: string, readonly kind: StdAiFailureKind, readonly status: number | null, readonly detail: string) {
    super(`${provider}: ${kind}${status ? ` ${status}` : ""}: ${detail}`);
  }
}

/** What kind of failure a provider's answer was (status and its own message). */
export function classifyFailure(status: number | null, message: string): StdAiFailureKind {
  const text = message.toLowerCase();
  if (/credit balance|billing|insufficient_quota|exceeded your current quota|purchase credits|payment/.test(text)) return "credit";
  if (status === 401 || status === 403 || /api key|api-key|authentication|unauthori[sz]ed|permission/.test(text)) return "key";
  if (/prompt is too long|context length|maximum context|too many tokens|context window/.test(text)) return "too_long";
  if (status === 404 || (/model/.test(text) && /not found|does not exist|invalid|not available|unsupported/.test(text))) return "model";
  if (status === 429 || /rate limit|rate_limit/.test(text)) return "rate";
  if (status === 529 || (status !== null && status >= 500) || /overloaded|timeout|timed out|aborted|network/.test(text)) return "busy";
  return "other";
}

function shortText(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function claudeModel(apiKey: string, model: string): StdAiModel {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return {
    name: model,
    provider: "anthropic",
    async complete(system, user, timeoutMs) {
      try {
        const message = await client.messages.create({
          model, max_tokens: 12_000,
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: user }],
        }, { timeout: timeoutMs });
        const text = message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
        return { text, provider: "anthropic", model: message.model, inputTokens: message.usage.input_tokens ?? 0, outputTokens: message.usage.output_tokens ?? 0 };
      } catch (caught) {
        const status = typeof (caught as { status?: unknown }).status === "number" ? (caught as { status: number }).status : null;
        const body = (caught as { error?: { error?: { message?: string; type?: string } } }).error?.error;
        const detail = shortText(body?.message ?? (caught instanceof Error ? caught.message : caught));
        throw new StdAiProviderError("anthropic", classifyFailure(status, `${body?.type ?? ""} ${detail}`), status, detail);
      }
    },
  };
}

export function openAiModel(apiKey: string, model: string): StdAiModel {
  return {
    name: model,
    provider: "openai",
    async complete(system, user, timeoutMs) {
      let response: Response;
      try {
        response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (caught) {
        const detail = shortText(caught instanceof Error ? caught.message : caught);
        throw new StdAiProviderError("openai", classifyFailure(null, `timeout ${detail}`), null, detail);
      }
      if (!response.ok) {
        let detail = "";
        try {
          const body = await response.json() as { error?: { message?: string; code?: string; type?: string } };
          detail = shortText(`${body.error?.code ?? body.error?.type ?? ""} ${body.error?.message ?? ""}`);
        } catch { /* no body */ }
        throw new StdAiProviderError("openai", classifyFailure(response.status, detail), response.status, detail || `HTTP ${response.status}`);
      }
      const body = await response.json() as { model?: string; choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      return { text: body.choices?.[0]?.message?.content ?? "", provider: "openai", model: body.model ?? model, inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 };
    },
  };
}
