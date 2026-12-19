import { createClient } from "@supabase/supabase-js";
import { handleInsightsRequest, insightsConfig, runInsights, type InsightsGateway, type InsightJob } from "./worker.ts";

function gateway(url: string, key: string): InsightsGateway {
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  return {
    async claim(limit, worker) {
      const { data, error } = await admin.rpc("call_ai_claim", { p_limit: limit, p_worker: worker });
      if (error) throw new Error("claim_failed");
      const value = (data ?? {}) as { calls?: InsightJob[]; openai_seconds_today?: number };
      return { calls: value.calls ?? [], openai_seconds_today: Number(value.openai_seconds_today ?? 0) };
    },
    async download(path) {
      const { data, error } = await admin.storage.from("call-recordings").download(path);
      if (error || !data) throw new Error("download_failed");
      return new Uint8Array(await data.arrayBuffer());
    },
    async finish(callId, worker, result) {
      const { error } = await admin.rpc("call_ai_finish", { p_call_id: callId, p_worker: worker, p_result: result });
      if (error) throw new Error("finish_failed");
    },
  };
}

Deno.serve((request) => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const config = insightsConfig((name) => Deno.env.get(name));
  const run = url && key ? () => runInsights(gateway(url, key), config, `call-insights:${crypto.randomUUID().slice(0, 8)}`) : null;
  return handleInsightsRequest(request, Deno.env.get("CALL_INSIGHTS_CRON_SECRET"), run);
});
