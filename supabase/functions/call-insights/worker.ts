/**
 * Reads call recordings for JewelOS Calling (migration 0590, docs/CALLING.md "Recording reading").
 *
 * Every five minutes (pg_cron, `schedule_call_insights_jobs`) the worker claims a few recorded calls, turns each into
 * text and reads it with fixed rules in code (`readCallTranscript`): no AI model and no tokens for the reading.
 *
 * Turning audio into text:
 *   1. the company's own Whisper server (`CALL_INSIGHTS_STT_URL`, an OpenAI-compatible /v1/audio/transcriptions
 *      endpoint such as faster-whisper-server or the Store Intelligence GPU processor). Free per call;
 *   2. OpenAI only when the owner switches it on (`CALL_INSIGHTS_OPENAI_FALLBACK=on`), with the cheapest model and a
 *      daily limit in minutes (`CALL_INSIGHTS_OPENAI_DAILY_MINUTES`, default 30). Past the limit calls wait for the
 *      next day; nothing is sent.
 * With neither, the worker does nothing and claims nothing.
 *
 * The transcript and the reading go back to the database (call_ai_finish), shown only to people with "See call
 * insights". Logs carry counts and fixed codes, never words.
 */
import { readCallTranscript } from "../../../packages/core/src/calling/insights.ts";

export type InsightJob = Readonly<{ call_id: string; recording_path: string | null; mime: string | null; bytes: number | null; duration_seconds: number | null }>;
export type InsightResult = Readonly<Record<string, unknown> & { status: "done" | "skipped" | "failed" | "later" }>;

export interface InsightsGateway {
  claim(limit: number, worker: string): Promise<{ calls: InsightJob[]; openai_seconds_today: number }>;
  download(path: string): Promise<Uint8Array>;
  finish(callId: string, worker: string, result: InsightResult): Promise<void>;
}

export type SpeechEngine = Readonly<{ engine: "self_hosted" | "openai"; url: string; key: string | null; model: string }>;
export type InsightsConfig = Readonly<{
  selfHosted: SpeechEngine | null;
  openai: (SpeechEngine & { dailySeconds: number }) | null;
  /** Longer calls are not read (cost and time); default 15 minutes. */
  maxSeconds: number;
  batch: number;
}>;

/** Whisper's file limit. */
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;

export function insightsConfig(env: (name: string) => string | undefined): InsightsConfig {
  const url = env("CALL_INSIGHTS_STT_URL")?.trim();
  const selfHosted: SpeechEngine | null = url && /^https?:\/\//.test(url)
    ? { engine: "self_hosted", url, key: env("CALL_INSIGHTS_STT_KEY")?.trim() || null, model: env("CALL_INSIGHTS_STT_MODEL")?.trim() || "whisper-1" }
    : null;
  const openAiKey = env("OPENAI_API_KEY")?.trim();
  const minutes = Number(env("CALL_INSIGHTS_OPENAI_DAILY_MINUTES") ?? "30");
  const openai = env("CALL_INSIGHTS_OPENAI_FALLBACK")?.trim().toLowerCase() === "on" && openAiKey
    ? { engine: "openai" as const, url: "https://api.openai.com/v1/audio/transcriptions", key: openAiKey,
        model: env("CALL_INSIGHTS_OPENAI_MODEL")?.trim() || "gpt-4o-mini-transcribe",
        dailySeconds: Number.isFinite(minutes) && minutes >= 0 ? Math.min(minutes, 1440) * 60 : 1800 }
    : null;
  return { selfHosted, openai, maxSeconds: 900, batch: 3 };
}

export type Transcript = Readonly<{ text: string; language: string | null }>;

/** One file to an OpenAI-compatible transcription endpoint. Throws a fixed code on failure. */
export async function transcribe(engine: SpeechEngine, audio: Uint8Array, mime: string, send: typeof fetch = fetch): Promise<Transcript> {
  const body = new FormData();
  const extension = mime.includes("mpeg") ? "mp3" : mime.includes("ogg") ? "ogg" : mime.includes("amr") ? "amr" : mime.includes("wav") ? "wav" : mime.includes("webm") ? "webm" : "m4a";
  body.append("file", new File([audio as BlobPart], `call.${extension}`, { type: mime }));
  body.append("model", engine.model);
  body.append("response_format", "json");
  body.append("temperature", "0");
  let response: Response;
  try {
    response = await send(engine.url, { method: "POST", body, headers: engine.key ? { authorization: `Bearer ${engine.key}` } : {} });
  } catch {
    throw new Error(`${engine.engine}_unreachable`);
  }
  if (!response.ok) throw new Error(`${engine.engine}_http_${response.status}`);
  const payload = await response.json() as { text?: unknown; language?: unknown };
  if (typeof payload.text !== "string") throw new Error(`${engine.engine}_bad_reply`);
  return { text: payload.text.trim(), language: typeof payload.language === "string" ? payload.language.slice(0, 20) : null };
}

export type RunSummary = Readonly<{ claimed: number; done: number; skipped: number; failed: number; later: number; skippedRun?: "no_transcriber" }>;

/** One run: claim, turn into text, read, give back. */
export async function runInsights(gateway: InsightsGateway, config: InsightsConfig, workerId: string, send: typeof fetch = fetch,
  log: (line: string) => void = console.log): Promise<RunSummary> {
  if (!config.selfHosted && !config.openai) return { claimed: 0, done: 0, skipped: 0, failed: 0, later: 0, skippedRun: "no_transcriber" };
  const { calls, openai_seconds_today } = await gateway.claim(config.batch, workerId);
  let openAiUsed = openai_seconds_today;
  const tally = { claimed: calls.length, done: 0, skipped: 0, failed: 0, later: 0 };
  for (const job of calls) {
    const seconds = Math.max(0, job.duration_seconds ?? 0);
    let result: InsightResult;
    try {
      if (!job.recording_path || !job.mime) result = { status: "skipped", error: "No recording" };
      else if (seconds > config.maxSeconds || (job.bytes ?? 0) > MAX_RECORDING_BYTES) result = { status: "skipped", error: "Too long to read" };
      else {
        const audio = await gateway.download(job.recording_path);
        let heard: Transcript | null = null;
        let engine: SpeechEngine | null = null;
        let failure: string | null = null;
        if (config.selfHosted) {
          try { heard = await transcribe(config.selfHosted, audio, job.mime, send); engine = config.selfHosted; }
          catch (caught) { failure = caught instanceof Error ? caught.message : "self_hosted_error"; }
        }
        if (!heard && config.openai) {
          if (openAiUsed + seconds > config.openai.dailySeconds) {
            failure = failure ?? "openai_daily_limit";
          } else {
            try { heard = await transcribe(config.openai, audio, job.mime, send); engine = config.openai; openAiUsed += seconds; }
            catch (caught) { failure = caught instanceof Error ? caught.message : "openai_error"; }
          }
        }
        if (!heard || !engine) {
          // The daily limit is not the call's fault: it waits without using an attempt.
          result = failure === "openai_daily_limit" && !config.selfHosted ? { status: "later", error: "Daily OpenAI limit reached" } : { status: "failed", error: failure ?? "no_transcript" };
        } else {
          const read = readCallTranscript(heard.text);
          result = { status: "done", engine: engine.engine, audio_seconds: seconds, language: heard.language, transcript: heard.text,
            interest: read.interest, outcome: read.outcome, visit_intent: read.visitIntent, visit_when: read.visitWhen,
            summary: read.summary, signals: read.signals, evidence: read.evidence };
        }
      }
    } catch (caught) {
      result = { status: "failed", error: caught instanceof Error ? caught.message.slice(0, 80) : "error" };
    }
    await gateway.finish(job.call_id, workerId, result);
    tally[result.status] += 1;
  }
  log(JSON.stringify({ event: "call_insights_run", ...tally, openai_seconds_today: openAiUsed }));
  return tally;
}

export const responseHeaders = { "Access-Control-Allow-Headers": "content-type,x-cron-secret", "Access-Control-Allow-Methods": "POST,OPTIONS", "Content-Type": "application/json" } as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

/** Compares without leaking how much of the secret matched. */
export function sameSecret(given: string | null, expected: string): boolean {
  if (given === null || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** Only the scheduler may run it: POST with the cron secret. */
export async function handleInsightsRequest(request: Request, secret: string | undefined, run: (() => Promise<RunSummary>) | null): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: responseHeaders });
  if (request.method !== "POST") return json(405, { error: "Use POST" });
  if (!secret || secret.length < 16) return json(503, { error: "Call insights are not configured" });
  if (!sameSecret(request.headers.get("x-cron-secret"), secret)) return json(401, { error: "Scheduler authorization required" });
  if (!run) return json(503, { error: "Call insights are not configured" });
  try {
    return json(200, await run());
  } catch (caught) {
    console.log(JSON.stringify({ event: "call_insights_failed", reason: caught instanceof Error ? caught.message.slice(0, 80) : "error" }));
    return json(500, { error: "Call insights run failed" });
  }
}
