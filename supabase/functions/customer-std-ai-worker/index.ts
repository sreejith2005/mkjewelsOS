import { createClient } from "@supabase/supabase-js";
import { claudeModel, openAiModel } from "../_shared/stdAiModels.ts";
import { handleWorker } from "./worker.ts";

/** See worker.ts. Cron-only; never call from a browser. */
Deno.serve(async (request: Request) => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const client = url && key ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null;
  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  const openAiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  const result = await handleWorker(request.headers.get("x-cron-secret"), {
    secret: Deno.env.get("CUSTOMER_STD_AI_CRON_SECRET"),
    rpc: client ? async (fn, args) => {
      const { data, error } = await client.rpc(fn, args);
      return { data, error: error ? { code: error.code, message: error.message } : null };
    } : null,
    primary: anthropicKey ? claudeModel(anthropicKey, Deno.env.get("STD_AI_MODEL")?.trim() || "claude-sonnet-5-5") : null,
    secondary: openAiKey ? openAiModel(openAiKey, Deno.env.get("STD_AI_OPENAI_MODEL")?.trim() || "gpt-4o") : null,
    budgetMs: 70_000,
    modelTimeoutMs: 100_000,
    now: () => Date.now(),
    log: (entry) => console.log(JSON.stringify(entry)),
  });
  return json(result.status, result.body);
});
