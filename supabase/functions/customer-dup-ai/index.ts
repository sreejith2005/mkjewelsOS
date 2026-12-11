import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { handleDupAi, type DupAiModel } from "./handler.ts";

/** See handler.ts. The provider keys stay in the Edge runtime. */
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, accept, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
};
const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry));

function claude(apiKey: string, model: string): DupAiModel {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return {
    name: model,
    async complete(system, user, timeoutMs) {
      const message = await client.messages.create({
        model, max_tokens: 4_000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: user }],
      }, { timeout: timeoutMs });
      const text = message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
      return { text, provider: "anthropic", model: message.model, inputTokens: message.usage.input_tokens ?? 0, outputTokens: message.usage.output_tokens ?? 0 };
    },
  };
}

function openAi(apiKey: string, model: string): DupAiModel {
  return {
    name: model,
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

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (request.method !== "POST") return respond(405, { error: "Method not allowed", code: "invalid_request" });
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) return respond(503, { error: "AI suggestions are not configured.", code: "unavailable" });
  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  const openAiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  const models: DupAiModel[] = [];
  if (anthropicKey) models.push(claude(anthropicKey, Deno.env.get("DUP_AI_MODEL")?.trim() || Deno.env.get("STD_AI_MODEL")?.trim() || "claude-sonnet-5-5"));
  if (openAiKey) models.push(openAi(openAiKey, Deno.env.get("STD_AI_OPENAI_MODEL")?.trim() || "gpt-4o"));
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
  const clientFor = (jwt: string) => createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const result = await handleDupAi(token, await request.text(), {
    models, timeoutMs: 60_000, log,
    authenticate: async (jwt) => {
      const { data, error } = await clientFor(jwt).auth.getUser(jwt);
      if (data?.user && !error) return "ok";
      return error && (!error.status || error.status >= 500) ? "unavailable" : "invalid";
    },
    actorFor: (jwt) => {
      const client = clientFor(jwt);
      return {
        rpc: async (fn, args) => {
          const { data, error } = await client.rpc(fn, args);
          return { data, error: error ? { code: error.code, message: error.message } : null };
        },
      };
    },
  });
  return respond(result.status, result.body);
});
