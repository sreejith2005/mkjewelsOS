import { getSupabase as db } from "@jewelos/api-client/client";
import type { VoiceDraftGap, VoiceTaskDraft } from "@jewelos/core";
import { uploadBody, type UploadSource } from "../runtime";

export type VoiceTaskInterpretation = Readonly<{
  transcript: string;
  draft: VoiceTaskDraft;
  gaps: readonly VoiceDraftGap[];
  /** "free": read without AI; "ai": read by the AI model (complex notes only). */
  reader?: "free" | "ai";
  /** Why a complex note was read without AI, when it was. */
  notice?: string | null;
}>;

/** React Native FormData streams this local file through its URI multipart part. */
export type NativeVoiceRecording = Readonly<{
  uri: string;
  name: string;
  size: number;
  type: string;
}>;

/**
 * The Edge Function reports its exact, safe reason in the response body. When
 * there is no body (the request never arrived, the function is not deployed,
 * or the platform cut it off), the status still says what went wrong.
 */
async function interpretationFailure(error: unknown, fallback: string): Promise<Error> {
  const context = (error as { context?: unknown }).context;
  if (!(context instanceof Response)) {
    return new Error("Could not reach the server. Check your internet connection and try again.");
  }
  try {
    const body = await context.clone().json() as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return new Error(body.error);
  } catch {
    // No JSON body: fall through to the status.
  }
  if (context.status === 401) return new Error("Your session has ended. Sign in again and retry.");
  if (context.status === 404) return new Error("The voice service (interpret-task-voice) is not deployed on the server. An admin needs to deploy it.");
  if (context.status === 504 || context.status === 546) return new Error("The voice service took too long to answer. Try again with a shorter recording.");
  return new Error(`${fallback.replace(/\.$/, "")} (error ${context.status}). Try again, or use Type instead.`);
}

function asInterpretation(value: unknown): VoiceTaskInterpretation {
  if (typeof value !== "object" || value === null) throw new Error("The voice note could not be interpreted.");
  const record = value as { transcript?: unknown; draft?: unknown; gaps?: unknown };
  if (typeof record.transcript !== "string" || typeof record.draft !== "object" || record.draft === null) {
    throw new Error("The voice note could not be interpreted.");
  }
  const extra = value as { reader?: unknown; notice?: unknown };
  return {
    transcript: record.transcript,
    draft: record.draft as VoiceTaskDraft,
    gaps: Array.isArray(record.gaps) ? record.gaps as VoiceDraftGap[] : [],
    reader: extra.reader === "ai" ? "ai" : "free",
    notice: typeof extra.notice === "string" && extra.notice.trim() ? extra.notice : null,
  };
}

/**
 * Sends an ephemeral recording to the interpretation function. The response is
 * only a draft: creation remains a separate reviewed, audited task mutation.
 */
export async function interpretTaskVoiceNote(file: UploadSource | NativeVoiceRecording): Promise<VoiceTaskInterpretation> {
  const body = new FormData();
  if ("uri" in file) {
    // React Native's FormData accepts a URI part; the DOM type only describes browser Blob parts.
    body.append("audio", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  } else {
    const bytes = uploadBody(file);
    const audio = bytes instanceof Blob ? bytes : new Blob([bytes], { type: file.type });
    body.append("audio", audio, file.name);
  }
  const { data, error } = await db().functions.invoke("interpret-task-voice", { method: "POST", body });
  if (error) throw await interpretationFailure(error, "Unable to interpret the voice note.");
  return asInterpretation(data);
}

/**
 * Free first: words the browser already turned into text (Web Speech API) are
 * read on the server without paid speech-to-text, and without AI unless the
 * note is complex. Returns the same draft as a recording would.
 */
export async function interpretTaskVoiceText(text: string): Promise<VoiceTaskInterpretation> {
  const body = new FormData();
  body.append("text", text);
  const { data, error } = await db().functions.invoke("interpret-task-voice", { method: "POST", body });
  if (error) throw await interpretationFailure(error, "Unable to interpret the voice note.");
  return asInterpretation(data);
}
