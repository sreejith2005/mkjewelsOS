import Anthropic from "@anthropic-ai/sdk";

/**
 * The two providers customer data clean-up uses (customer-std-ai and
 * customer-std-ai-worker). Only spellings and the field's values are sent;
 * keys stay in the Edge runtime.
 */
export type StdAiReply = Readonly<{ text: string; provider: string; model: string; inputTokens: number; outputTokens: number }>;
export type StdAiModel = Readonly<{ name: string; provider: string; complete(system: string, user: string, timeoutMs: number): Promise<StdAiReply> }>;

export function claudeModel(apiKey: string, model: string): StdAiModel {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return {
    name: model,
    provider: "anthropic",
    async complete(system, user, timeoutMs) {
      const message = await client.messages.create({
        model, max_tokens: 12_000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: user }],
      }, { timeout: timeoutMs });
      const text = message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
      return { text, provider: "anthropic", model: message.model, inputTokens: message.usage.input_tokens ?? 0, outputTokens: message.usage.output_tokens ?? 0 };
    },
  };
}

export function openAiModel(apiKey: string, model: string): StdAiModel {
  return {
    name: model,
    provider: "openai",
    async complete(system, user, timeoutMs) {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`openai ${response.status}`);
      const body = await response.json() as { model?: string; choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      return { text: body.choices?.[0]?.message?.content ?? "", provider: "openai", model: body.model ?? model, inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 };
    },
  };
}
