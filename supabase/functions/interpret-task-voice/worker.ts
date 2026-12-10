import {
  buildVoiceTaskDraft,
  matchPersonBySpokenName,
  matchPersonMentionInTranscript,
  voiceDraftGaps,
  type VoiceResolutionContext,
  type VoiceTaskDraft,
  type VoiceTaskHints,
  type VoiceTaskMode,
  type VoiceTaskPriority,
} from "../../../packages/core/src/voiceTaskDraft.ts";
import { resolveVoiceDeadline, type VoiceDeadline } from "../../../packages/core/src/voiceDeadline.ts";
import { readVoiceTaskLocally } from "../../../packages/core/src/voiceLocalHints.ts";

/**
 * Interpretation of a task voice note. This worker transcribes, extracts
 * free-text hints, and hands back a draft. It never writes a task:
 * `create_manual_task_with_mode_with_audit` remains the only write path, and
 * the author still presses Assign in the composer.
 */

// Upload limits, the error type, and the spoken-text guards live in the shared
// transcription module (Ask Kiara Phase 7). They keep their original names here
// so this worker's callers and tests are unchanged.
import {
  VOICE_NOTE_CONTENT_TYPES,
  VOICE_NOTE_MAX_BYTES,
  VOICE_NOTE_MAX_SECONDS,
  VoiceTranscriptionError as VoiceInterpretationError,
  assertTranscriptWasSpoken,
  assertVoiceUpload,
  type VoiceAudioUpload,
  type VoiceTranscription,
} from "../_shared/voice/transcribe.ts";

export {
  VOICE_NOTE_CONTENT_TYPES,
  VOICE_NOTE_MAX_BYTES,
  VOICE_NOTE_MAX_SECONDS,
  VoiceInterpretationError,
  assertTranscriptWasSpoken,
  assertVoiceUpload,
};
export type { VoiceAudioUpload, VoiceTranscription };

export type VoiceExtractionContext = Readonly<{
  /**
   * The one reference instant for this request. Relative deadlines resolve
   * against it in `timeZone`; the extraction model is never shown it.
   */
  nowIso: string;
  /** The tenant's IANA timezone. */
  timeZone: string;
  departmentLabels: readonly string[];
  peopleNames: readonly string[];
}>;

export type VoiceInterpretationGateway = Readonly<{
  transcribe: (upload: VoiceAudioUpload) => Promise<string | VoiceTranscription>;
  /** The paid AI reader; null when no OpenAI key is set. */
  extract: ((transcript: string, context: VoiceExtractionContext) => Promise<unknown>) | null;
}>;

/** What the speaker said: a recording, or words the browser already turned into text (free). */
export type VoiceSource = VoiceAudioUpload | Readonly<{ text: string }>;

/** Words typed or transcribed in the browser: a sentence, not an essay. */
export const VOICE_TEXT_MAX_LENGTH = 2_000;

export type VoiceInterpretOptions = Readonly<{
  /**
   * Read simple notes without the AI model (owner, 2026-12-10: credits only
   * for complex tasks). Complex notes still go to the model; if it cannot be
   * used (no key, no credit, outage) the free reading is used instead.
   */
  preferFree?: boolean;
}>;

/** The strict JSON schema the extraction model must answer with. */
export const VOICE_HINTS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "assignee_hint", "department_hint", "date_expression", "time_expression", "priority", "task_type", "checklist_items"],
  properties: {
    title: { type: "string", description: "Short imperative task title drawn from the note." },
    description: { type: "string", description: "Every detail from the note beyond the title, in English: what exactly to do, quantities, items, customers, places, steps, conditions and reasons. Empty string only when the note says nothing beyond the title, the person and the deadline." },
    assignee_hint: { type: ["string", "null"], description: "The person's name exactly as spoken, or null when no person was named." },
    department_hint: { type: ["string", "null"], description: "The department name or code as spoken, or null." },
    date_expression: { type: ["string", "null"], description: "The deadline day in the speaker's own words, e.g. \"next Monday\" or \"30 September\". Never a computed date. Null when no day was said." },
    time_expression: { type: ["string", "null"], description: "The deadline time of day in the speaker's own words, e.g. \"3 pm\". Null when no time was said." },
    priority: { type: ["string", "null"], enum: ["high", "medium", "low", null] },
    task_type: { type: "string", enum: ["delegation", "checklist"] },
    checklist_items: { type: "array", items: { type: "string" } },
  },
} as const;

export function buildExtractionInstructions(context: VoiceExtractionContext): string {
  return [
    "You convert a spoken task instruction into structured fields for a task assignment form at MK Jewels, a jewellery retailer in India.",
    "The transcript is machine speech-to-text of Indian English that may mix in Hindi or Malayalam words, so names can be misspelt.",
    'Report the deadline exactly as it was said; the application works out the calendar date. date_expression is only the words naming the day, such as "tomorrow", "next Monday", "Monday of next week", "second week of next month", "last Friday of this month", "in 3 days", "tonight", or "30 September". time_expression is only the words naming the time of day, such as "3 pm", "10:30 in the morning", or "evening". Copy the words as spoken (translate a Hindi or Malayalam deadline word-for-word into English, e.g. "parson" -> "day after tomorrow"). Never convert them into a date, weekday, or number the speaker did not say, never add a year, and never fill in a deadline that was not spoken.',
    'title is a short imperative summary of the work in English, for example "Count the display stock". Never copy the whole transcript into the title.',
    "description must keep every detail the speaker gave beyond the title - what exactly to do, quantities, item or customer names, places, steps, conditions, reasons - written as one or more clear English sentences. Do not summarise details away and do not repeat the deadline or the person's name there.",
    "Return assignee_hint as the person's name. When the spoken name clearly refers to one of the listed people, return that person's name exactly as listed; otherwise return it as spoken. Never invent a name that was not said, and never return an identifier.",
    "Return department_hint when a team or department was named, using the department's name or code exactly as listed when it clearly refers to one of them.",
    'Use task_type "checklist" only when the note clearly lists several steps to tick off; otherwise "delegation" with an empty checklist_items array.',
    "Set any field the note did not supply to null. Do not guess a deadline, a person, or a priority that was not spoken.",
    "If the transcript is not a work instruction at all - silence, noise, music or lyrics, a greeting, or unrelated talk - return an empty title and null for every hint.",
    context.departmentLabels.length > 0 ? `Departments that exist: ${context.departmentLabels.join(", ")}.` : "",
    context.peopleNames.length > 0 ? `People who may be assigned: ${context.peopleNames.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

/** The transcription prompt budget. Whisper keeps only its final 224 tokens. */
const TRANSCRIPTION_PROMPT_MAX_CHARS = 600;

/**
 * Spellings for the speech-to-text model: department codes and staff names,
 * nothing else. It must never describe a scene ("a manager assigns a task"):
 * given one, a model that cannot hear the clip writes a plausible message to
 * fit it instead of transcribing. Cut to the budget at a word boundary.
 */
export function buildTranscriptionPrompt(context: VoiceExtractionContext): string {
  const words: string[] = [];
  let length = 0;
  for (const word of [...context.departmentLabels, ...context.peopleNames]) {
    if (length + word.length + 2 > TRANSCRIPTION_PROMPT_MAX_CHARS) break;
    words.push(word);
    length += word.length + 2;
  }
  return words.length > 0 ? `${words.join(", ")}.` : "";
}

function normalizeTranscription(value: string | VoiceTranscription): VoiceTranscription {
  return typeof value === "string" ? { text: value, durationSeconds: null, noSpeech: null } : value;
}

/** True when the note carried nothing a task could be built from. */
export function hintsCarryNoTask(hints: VoiceTaskHints): boolean {
  return !hints.title && !hints.assignee_hint && !hints.department_hint && !hints.date_expression && !hints.time_expression && hints.checklist_items.length === 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asPriority(value: unknown): VoiceTaskPriority | null {
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

function asMode(value: unknown): VoiceTaskMode {
  return value === "checklist" ? "checklist" : "delegation";
}

/** Model output is untrusted input, so every field is narrowed before use. */
export function parseExtractionHints(value: unknown): VoiceTaskHints {
  if (typeof value !== "object" || value === null) throw new VoiceInterpretationError(502, "The voice note could not be interpreted");
  const record = value as Record<string, unknown>;
  const items = Array.isArray(record.checklist_items) ? record.checklist_items : [];
  return {
    title: asString(record.title).trim().slice(0, 200),
    description: asString(record.description).trim().slice(0, 2_000),
    assignee_hint: asNullableString(record.assignee_hint),
    department_hint: asNullableString(record.department_hint),
    date_expression: asNullableString(record.date_expression)?.slice(0, 120) ?? null,
    time_expression: asNullableString(record.time_expression)?.slice(0, 80) ?? null,
    priority: asPriority(record.priority),
    task_type: asMode(record.task_type),
    checklist_items: items.flatMap((item) => typeof item === "string" && item.trim() ? [item.trim().slice(0, 200)] : []).slice(0, 50),
  };
}

export type VoiceInterpretation = Readonly<{
  transcript: string;
  draft: VoiceTaskDraft;
  gaps: readonly string[];
  /** "free": read without AI; "ai": read by the AI model. */
  reader: "free" | "ai";
  /** Why a complex note was read without AI, when it was. */
  notice: string | null;
}>;

/**
 * `loadResolution` runs after the deadline is resolved because the roster
 * snapshot depends on it - availability and open load are both per-day facts.
 * The model reports what was said; `resolveVoiceDeadline` alone decides which
 * day that is, against the request's single reference instant.
 */
export async function interpretVoiceTask(
  gateway: VoiceInterpretationGateway,
  source: VoiceSource,
  loadResolution: (hints: VoiceTaskHints, deadline: VoiceDeadline) => Promise<VoiceResolutionContext>,
  extraction: VoiceExtractionContext,
  options: VoiceInterpretOptions = {},
): Promise<VoiceInterpretation> {
  let transcript: string;
  if ("text" in source) {
    transcript = source.text.replace(/\s+/g, " ").trim();
    if (!transcript || !/\p{L}/u.test(transcript)) throw new VoiceInterpretationError(422, "Nothing was heard. Speak close to the microphone and try again.");
    if (transcript.length > VOICE_TEXT_MAX_LENGTH) throw new VoiceInterpretationError(413, "Keep the task under 2,000 characters");
  } else {
    assertVoiceUpload(source);
    const transcription = normalizeTranscription(await gateway.transcribe(source));
    transcript = transcription.text.trim();
    if (!transcript) throw new VoiceInterpretationError(422, "Nothing was said in the recording");
    assertTranscriptWasSpoken(transcription);
  }
  const { hints, reader, notice } = await readHints(gateway, transcript, extraction, options);
  if (hintsCarryNoTask(hints)) throw new VoiceInterpretationError(422, "No task was heard in that recording. Check your microphone, speak clearly, and try again.");
  const deadline = resolveVoiceDeadline({
    dateExpression: hints.date_expression,
    timeExpression: hints.time_expression,
    now: extraction.nowIso,
    timeZone: extraction.timeZone,
  });
  const resolution = await loadResolution(hints, deadline);
  const mentioned = matchPersonBySpokenName(hints.assignee_hint, resolution.people)
    ? undefined
    : matchPersonMentionInTranscript(transcript, resolution.people);
  const resolvedHints = mentioned ? { ...hints, assignee_hint: mentioned.employee_name } : hints;
  const draft = buildVoiceTaskDraft(resolvedHints, resolution, deadline, transcript);
  return { transcript, draft, gaps: voiceDraftGaps(draft), reader, notice };
}

const FALLBACK_REASONS: Readonly<Record<string, string>> = {
  openai_no_credit: "the OpenAI account has no credit left",
  openai_key_invalid: "the OpenAI key was not accepted",
  openai_busy: "OpenAI was busy",
  openai_down: "OpenAI had a problem",
  openai_unreachable: "OpenAI could not be reached",
};

/**
 * Free first: a simple note is read without AI. A complex one goes to the AI
 * reader when there is one; a provider failure there (no credit, bad key,
 * outage) falls back to the free reading with a notice instead of failing.
 */
async function readHints(
  gateway: VoiceInterpretationGateway,
  transcript: string,
  extraction: VoiceExtractionContext,
  options: VoiceInterpretOptions,
): Promise<{ hints: VoiceTaskHints; reader: "free" | "ai"; notice: string | null }> {
  const local = options.preferFree ? readVoiceTaskLocally(transcript, { peopleNames: extraction.peopleNames }) : null;
  if (local && (!local.complex || !gateway.extract)) return { hints: local.hints, reader: "free", notice: null };
  if (!gateway.extract) throw new VoiceInterpretationError(503, "Voice tasks are not set up: the OpenAI API key is missing on the server. An admin needs to add the Supabase secret OPENAI_API_KEY.");
  try {
    return { hints: parseExtractionHints(await gateway.extract(transcript, extraction)), reader: "ai", notice: null };
  } catch (caught) {
    // Only a provider failure (it carries a reason such as openai_no_credit) falls back.
    if (local && caught instanceof VoiceInterpretationError && caught.reason?.startsWith("openai_")) {
      return { hints: local.hints, reader: "free", notice: `Read without AI (${FALLBACK_REASONS[caught.reason] ?? "the AI reader was unavailable"}). Check the task before assigning it.` };
    }
    throw caught;
  }
}
