import { createClient } from "@supabase/supabase-js";
import { anthropicModel } from "../fms-ai/model.ts";
import { makeChecklist, type SopDocument } from "./worker.ts";

/**
 * Store Intelligence: proposes a sales checklist from SOP documents that are already in Ask Kiara (migration 0692). verify_jwt stays on.
 * Every read and write runs as the person who pressed the button: the database checks the permission, hands out the texts of the chosen
 * documents and compares every step with them. No service-role key. The documents go to Claude, where Ask Kiara sends them already;
 * nothing of a customer is sent. The answer comes at once; the work goes on and the page asks for it.
 */
const headers = { "Access-Control-Allow-Headers": "authorization, apikey, content-type, accept, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Origin": "*" };
const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return respond(405, { code: "invalid_request" });
  const [url, anon, key] = [Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_ANON_KEY"), Deno.env.get("ANTHROPIC_API_KEY")];
  if (!url || !anon || !key) return respond(503, { code: "not_configured" });
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return respond(401, { code: "unauthenticated" });
  const raw = await request.text(); if (raw.length > 10_000) return respond(413, { code: "invalid_request" });
  let ids: unknown; try { ids = (JSON.parse(raw) as { document_ids?: unknown }).document_ids; } catch { return respond(400, { code: "invalid_request" }); }
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id))) return respond(400, { code: "invalid_request" });
  const client = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: user, error: signedOut } = await client.auth.getUser(token); if (signedOut || !user.user) return respond(401, { code: "unauthenticated" });
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await client.rpc(fn, args); return { data: data as unknown, error: error ? { code: error.code, message: error.message } : null }; };
  const started = await rpc("recording_checklist_start", { p_document_ids: ids });
  if (started.error) return respond(started.error.code === "42501" ? 403 : 400, { code: /^recording_[a-z_]+$/.test(started.error.message) ? started.error.message : "unavailable" });
  const { draft_id, documents } = started.data as { draft_id: string; documents: readonly SopDocument[] }; // Built by recording_checklist_start.
  const model = anthropicModel(key, Deno.env.get("SOP_AI_MODEL")?.trim() || "claude-sonnet-5-6", "low", 20_000);
  const work = makeChecklist(draft_id, documents, { rpc, model, timeoutMs: 330_000, log: (entry) => console.log(JSON.stringify(entry)) });
  // Supabase ends a waiting request at 150 s; work that goes on in the background may take as long as the function may live.
  if (typeof EdgeRuntime === "undefined") await work; else EdgeRuntime.waitUntil(work);
  return respond(202, { draft_id });
});
