import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Loader2, Mic, Pause, PenLine, Play, Settings2, Square, UserPlus, X } from "lucide-react";
import {
  HOME_DELEGATION_RANGES,
  formatTaskPerformanceScore,
  homeDelegationRangeContext,
  homeDelegationStats,
  type HomeDelegationRange,
} from "@jewelos/core";
import { loadHomePinnedEmployees, type HomePinnedEmployee } from "@jewelos/data/tasks/homePins";
import type { UserProfile } from "@/types";
import { Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { lazyPage } from "@/lib/lazyPage";
import { fetchEmployeeTaskProgress } from "@/features/analytics/api";
import type { EmployeeProgressRow } from "@/features/analytics/types";
import { VOICE_NOTE_MAX_SECONDS, useVoiceRecorder, type VoiceRecorder } from "@/features/voice/useVoiceRecorder";
import { interpretTaskVoiceNote, type VoiceTaskInterpretation } from "@/features/tasks/voiceApi";

const GlobalVoiceTaskComposer = lazyPage("home-delegation-composer", () => import("@/features/tasks/GlobalVoiceTaskComposer").then((module) => ({ default: module.GlobalVoiceTaskComposer })));
const HomePinManager = lazyPage("home-pin-manager", () => import("./HomePinManager").then((module) => ({ default: module.HomePinManager })));

/** The speaker's chosen microphone on this device only; not sensitive, and optional. */
const MIC_STORAGE_KEY = "jewelos:home-delegation-mic";
function readStoredMic(): string {
  try { return window.localStorage.getItem(MIC_STORAGE_KEY) ?? ""; } catch { return ""; }
}
function storeMic(id: string) {
  try {
    if (id) window.localStorage.setItem(MIC_STORAGE_KEY, id);
    else window.localStorage.removeItem(MIC_STORAGE_KEY);
  } catch { /* Storage can be unavailable (private mode, some WebViews); the default microphone still works. */ }
}

type Microphone = Readonly<{ id: string; label: string }>;

/** Lists audio inputs. Labels appear only after the first microphone permission. */
function useMicrophones(): readonly Microphone[] {
  const [microphones, setMicrophones] = useState<readonly Microphone[]>([]);
  useEffect(() => {
    const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!devices?.enumerateDevices) return;
    let active = true;
    const load = () => {
      devices.enumerateDevices()
        .then((list) => {
          if (!active) return;
          const inputs = list.filter((device) => device.kind === "audioinput" && device.deviceId && device.deviceId !== "default" && device.deviceId !== "communications");
          setMicrophones(inputs.map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` })));
        })
        .catch(() => { if (active) setMicrophones([]); });
    };
    load();
    devices.addEventListener?.("devicechange", load);
    return () => { active = false; devices.removeEventListener?.("devicechange", load); };
  }, []);
  return microphones;
}

type Preview = Readonly<{ personId: string; interpretation?: VoiceTaskInterpretation | undefined }>;

/**
 * Home quick delegation: the leader's pinned people, each with today's (or this
 * week's / month's) task counts and a microphone. Tapping a microphone records
 * straight away for that person; the note is interpreted by the existing
 * interpret-task-voice function and opens in the Tasks composer as a preview,
 * already assigned to that person. Nothing is saved until Assign is pressed,
 * through the same audited task RPC as the Tasks page.
 *
 * Counts come from get_employee_task_progress (Task Control), and the scores
 * are the existing Task Control scores; a person outside the caller's Task
 * Control scope shows no counts rather than zeros.
 */
export function HomeDelegationSection({ canVoice = true, onNavigate, onOpenPerson, profile, refreshSignal }: Readonly<{
  /** tasks.voice_assign: without it each person gets a Type button instead of a mic. */
  canVoice?: boolean;
  onNavigate: (path: string) => void;
  /** Where a name leads; Home opens the person's tasks in Task Control, the Dashboard their report. */
  onOpenPerson?: ((person: HomePinnedEmployee) => void) | undefined;
  profile: UserProfile;
  /** Changes when Home's realtime refresh fires. */
  refreshSignal: number;
}>) {
  const [pins, setPins] = useState<readonly HomePinnedEmployee[] | null>(null);
  const [pinsError, setPinsError] = useState<string | null>(null);
  const [pinsGeneration, setPinsGeneration] = useState(0);
  const [range, setRange] = useState<HomeDelegationRange>("today");
  const [progress, setProgress] = useState<ReadonlyMap<string, EmployeeProgressRow> | null>(null);
  const [progressFailed, setProgressFailed] = useState(false);
  const [progressGeneration, setProgressGeneration] = useState(0);
  const [recordingFor, setRecordingFor] = useState<string | null>(null);
  // The person a recording in flight belongs to, read when its result arrives.
  const recordingForRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [composerLoading, setComposerLoading] = useState(false);
  const [managing, setManaging] = useState(false);
  const [micId, setMicId] = useState(readStoredMic);
  const microphones = useMicrophones();

  useEffect(() => {
    let active = true;
    setPinsError(null);
    loadHomePinnedEmployees()
      .then((rows) => { if (active) setPins(rows); })
      .catch(() => { if (active) setPinsError("Your pinned people could not be loaded."); });
    return () => { active = false; };
  }, [pinsGeneration]);

  const needsCounts = Boolean(pins?.some((person) => person.countsVisible));
  useEffect(() => {
    if (!needsCounts) { setProgress(null); return; }
    let active = true;
    setProgressFailed(false);
    fetchEmployeeTaskProgress(homeDelegationRangeContext(range))
      .then((result) => { if (active) setProgress(new Map(result.employees.map((row) => [row.user_profile_id, row]))); })
      .catch(() => { if (active) { setProgress(null); setProgressFailed(true); } });
    return () => { active = false; };
  }, [needsCounts, range, refreshSignal, progressGeneration]);

  const recorder = useVoiceRecorder<VoiceTaskInterpretation>({
    filenameStem: "voice-note",
    deviceId: micId || null,
    messages: {
      unsupported: "This browser cannot record audio. Use Type instead to fill the task in by hand.",
      tooShort: "That was too short. Tap the mic, say the task, then tap Done.",
      failed: "Unable to interpret the voice note. Try again, or use Type instead.",
    },
    upload: interpretTaskVoiceNote,
    onResult: (interpretation) => {
      const personId = recordingForRef.current;
      recordingForRef.current = null;
      setRecordingFor(null);
      if (personId) { setComposerLoading(true); setPreview({ personId, interpretation }); }
    },
  });
  const busy = recorder.state !== "idle";

  const startFor = (personId: string) => {
    if (busy) return;
    recordingForRef.current = personId;
    setRecordingFor(personId);
    void recorder.start();
  };
  const typeFor = (personId: string) => {
    recordingForRef.current = null;
    setRecordingFor(null);
    setComposerLoading(true);
    setPreview({ personId });
  };
  const closePreview = useCallback(() => { setPreview(null); setComposerLoading(false); }, []);
  const composerReady = useCallback(() => setComposerLoading(false), []);
  const created = useCallback(() => { setPreview(null); setComposerLoading(false); setProgressGeneration((value) => value + 1); }, []);
  const chooseMic = (id: string) => { setMicId(id); storeMic(id); };

  return (
    <section aria-labelledby="home-delegation-heading" className="ds-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-task-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold" id="home-delegation-heading">Quick delegation</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">{canVoice ? "Tap a mic and say the task. You check it before it is assigned." : "Tap Type to write a task for that person. You check it before it is assigned."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div aria-label="Count period" className="flex rounded-full border border-task-border bg-task-muted p-0.5" role="group">
            {HOME_DELEGATION_RANGES.map((option) => (
              <button aria-pressed={range === option.id} className={cn("min-h-9 rounded-full px-3 text-xs font-semibold transition-colors", range === option.id ? "bg-gold-sheen text-on-gold" : "text-task-text-muted hover:text-task-text")} key={option.id} onClick={() => setRange(option.id)} type="button">{option.label}</button>
            ))}
          </div>
          {canVoice && microphones.length > 1 ? (
            <label className="flex min-h-9 items-center gap-1.5 rounded-full border border-task-border px-2 text-xs text-task-text-muted">
              <Mic aria-hidden className="size-3.5" />
              <span className="sr-only">Microphone</span>
              <select className="max-w-[10rem] truncate bg-transparent py-1 text-xs text-task-text focus:outline-none" disabled={busy} onChange={(event) => chooseMic(event.target.value)} value={microphones.some((mic) => mic.id === micId) ? micId : ""}>
                <option value="">Default microphone</option>
                {microphones.map((mic) => <option key={mic.id} value={mic.id}>{mic.label}</option>)}
              </select>
            </label>
          ) : null}
          <button className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-task-border px-3 text-xs font-semibold text-task-text hover:border-gold/40 hover:bg-gold/5" disabled={busy} onClick={() => setManaging(true)} type="button"><Settings2 aria-hidden className="size-3.5" />Manage people</button>
        </div>
      </div>

      {pinsError ? (
        <div className="p-4"><Notice tone="danger">{pinsError}</Notice><button className="mt-2 min-h-9 rounded-full px-3 text-sm font-semibold text-gold-secondary hover:bg-gold/10" onClick={() => setPinsGeneration((value) => value + 1)} type="button">Try again</button></div>
      ) : pins === null ? (
        <div className="flex items-center gap-2 p-4 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading your people…</div>
      ) : pins.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-gold/10 text-gold-secondary"><UserPlus aria-hidden className="size-6" /></span>
          <p className="mt-3 text-sm font-semibold">Pin the people you delegate to most</p>
          <p className="mt-1 max-w-sm text-sm text-task-text-muted">Up to 20 people, each with their own mic. Only you see your list.</p>
          <button className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-gold-sheen px-4 text-sm font-semibold text-on-gold shadow-gold" onClick={() => setManaging(true)} type="button">Choose people</button>
        </div>
      ) : (
        <>
          {progressFailed ? <p className="border-b border-task-border px-4 py-2 text-xs text-task-text-muted">Task counts are unavailable right now. You can still assign by voice.</p> : null}
          <ul aria-label="Pinned people" className="divide-y divide-task-border">
            {pins.map((person) => (
              <DelegationRow
                active={recordingFor === person.id}
                canVoice={canVoice}
                disabled={busy && recordingFor !== person.id}
                key={person.id}
                onCancel={() => { recorder.cancel(); recordingForRef.current = null; setRecordingFor(null); }}
                onMic={() => startFor(person.id)}
                onOpen={() => onOpenPerson ? onOpenPerson(person) : onNavigate(`/task-templates?tab=tasks&user=${encodeURIComponent(person.id)}`)}
                onPause={recorder.pause}
                onResume={recorder.resume}
                onStop={recorder.stop}
                onType={() => typeFor(person.id)}
                person={person}
                progress={person.countsVisible && progress ? progress.get(person.id) ?? null : undefined}
                recorder={recordingFor === person.id ? recorder : null}
              />
            ))}
          </ul>
        </>
      )}

      {composerLoading ? <div className="fixed inset-0 z-40 flex items-center justify-center bg-obsidian/30" role="status"><span className="flex items-center gap-2 rounded-full bg-task-bg px-4 py-2 text-sm font-semibold shadow-lift"><Loader2 aria-hidden className="size-4 animate-spin" />Opening the task preview…</span></div> : null}
      {preview ? (
        <Suspense fallback={null}>
          <GlobalVoiceTaskComposer canUseVoice={canVoice} initialVoice={preview.interpretation} onClose={closePreview} onCreated={created} onReady={composerReady} presetAssigneeId={preview.personId} profile={profile} />
        </Suspense>
      ) : null}
      {managing ? (
        <Suspense fallback={null}>
          <HomePinManager onClose={() => setManaging(false)} onSaved={() => { setManaging(false); setPinsGeneration((value) => value + 1); }} pinned={pins ?? []} />
        </Suspense>
      ) : null}
      <span aria-live="polite" className="sr-only">{recordingFor && recorder.state === "recording" ? `Recording for ${pins?.find((person) => person.id === recordingFor)?.name ?? "the selected person"}` : ""}</span>
    </section>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}

function formatClock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type RecorderView = VoiceRecorder;

function DelegationRow({ active, canVoice, disabled, onCancel, onMic, onOpen, onPause, onResume, onStop, onType, person, progress, recorder }: Readonly<{
  active: boolean;
  canVoice: boolean;
  disabled: boolean;
  onCancel: () => void;
  onMic: () => void;
  onOpen: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onType: () => void;
  person: HomePinnedEmployee;
  /** undefined: counts not shown for this person; null: no work in the period. */
  progress: EmployeeProgressRow | null | undefined;
  recorder: RecorderView | null;
}>) {
  const stats = progress === undefined ? null : homeDelegationStats(progress);
  const subtitle = [person.departmentName, person.designation].filter(Boolean).join(" · ") || person.branchName;
  const state = active ? recorder?.state ?? "idle" : "idle";
  const recording = state === "recording" || state === "paused";
  const elapsed = recorder ? VOICE_NOTE_MAX_SECONDS - recorder.secondsLeft : 0;
  return (
    <li className={cn("px-4 py-3", active && "bg-gold/5")}>
      <div className="flex items-center gap-3">
        <button aria-label={`Open ${person.name}'s tasks`} className="group flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left" onClick={onOpen} type="button">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-sm font-semibold text-gold-secondary">{initials(person.name)}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 text-sm font-semibold"><span className="truncate">{person.name}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted group-hover:text-gold-secondary" /></span>
            <span className="block truncate text-xs text-task-text-muted">{subtitle}</span>
          </span>
        </button>
        <dl className="hidden shrink-0 grid-cols-5 gap-3 text-center md:grid" aria-label={`${person.name} task counts`}>
          <Stat label="Tasks" value={stats?.assigned} />
          <Stat label="Pending" value={stats?.pending} />
          <Stat label="Done" tone="success" value={stats?.completed} />
          <Stat label="Overdue" tone={stats?.overdue ? "danger" : undefined} value={stats?.overdue} />
          <Stat label="Done %" value={stats ? stats.completionPercent === null ? "—" : `${stats.completionPercent}%` : undefined} />
        </dl>
        <span className="hidden w-28 shrink-0 text-right text-xs lg:block" title="Work not done %: the Task Control score for the period">
          <span className="block font-semibold tabular-nums">{stats ? formatTaskPerformanceScore(stats.pendingScore) : "—"}</span>
          <span className="text-task-text-muted">Work not done</span>
        </span>
        {canVoice ? <button
          aria-label={`Record a task for ${person.name}`}
          className={cn("flex size-11 shrink-0 items-center justify-center rounded-full transition", recording ? "bg-danger/15 text-danger" : "bg-gold-sheen text-on-gold shadow-gold hover:brightness-105", disabled && "opacity-40")}
          disabled={disabled || (active && state !== "idle")}
          onClick={onMic}
          title={`Record a task for ${person.name}`}
          type="button"
        >
          {active && (state === "starting" || state === "processing") ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Mic aria-hidden className="size-5" />}
        </button> : (
          <button aria-label={`Type a task for ${person.name}`} className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-gold-sheen px-4 text-sm font-semibold text-on-gold shadow-gold hover:brightness-105", disabled && "opacity-40")} disabled={disabled} onClick={onType} type="button">
            <PenLine aria-hidden className="size-4" />Type
          </button>
        )}
      </div>
      <p className="mt-1 pl-[3.25rem] text-xs text-task-text-muted md:hidden">
        {stats ? `${stats.assigned} tasks · ${stats.pending} pending · ${stats.completed} done${stats.overdue ? ` · ${stats.overdue} overdue` : ""}` : "Counts are shown only for people in your Task Control scope"}
      </p>

      {active && state !== "idle" ? (
        <div className="mt-3 rounded-xl border border-task-border bg-task-bg p-3" data-testid="delegation-recorder">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="flex min-w-0 flex-1 basis-full items-center gap-2 text-sm font-semibold sm:basis-auto">
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", state === "recording" ? "animate-pulse bg-danger" : "bg-task-text-muted")} />
              <span className="min-w-0">
                {state === "starting" ? `Starting microphone for ${person.name}…`
                  : state === "processing" ? `Transcribing and preparing ${person.name}'s task…`
                    : `${state === "paused" ? "Paused" : "Recording"} for ${person.name} · ${formatClock(elapsed)} / ${formatClock(VOICE_NOTE_MAX_SECONDS)}`}
              </span>
            </p>
            <div className="flex items-center gap-1.5">
              {recording ? (state === "recording"
                ? <RecorderButton label="Pause" onClick={onPause}><Pause aria-hidden className="size-4" /></RecorderButton>
                : <RecorderButton label="Resume" onClick={onResume}><Play aria-hidden className="size-4" /></RecorderButton>) : null}
              {recording ? <RecorderButton label="Done" onClick={onStop} primary><Square aria-hidden className="size-4" /></RecorderButton> : null}
              {state !== "processing" ? <RecorderButton label="Cancel" onClick={onCancel}><X aria-hidden className="size-4" /></RecorderButton> : null}
            </div>
          </div>
          {state === "recording" && recorder ? (
            <div aria-label="Microphone level" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(recorder.level * 100)} className="mt-2 h-1.5 overflow-hidden rounded-full bg-task-muted" role="meter">
              <div className="h-full rounded-full bg-gold transition-[width] duration-100" style={{ width: `${Math.round(recorder.level * 100)}%` }} />
            </div>
          ) : null}
          {recording ? <p className="mt-2 text-xs text-task-text-muted">Say what to do and by when, then press Done.</p> : null}
        </div>
      ) : null}
      {active && recorder?.error && state === "idle" ? (
        <div className="mt-3 space-y-2">
          <Notice tone="danger">{recorder.error}</Notice>
          <div className="flex gap-2">
            <button className="min-h-9 rounded-full px-3 text-sm font-semibold text-gold-secondary hover:bg-gold/10" onClick={onMic} type="button">Try again</button>
            <button className="min-h-9 rounded-full px-3 text-sm font-semibold text-task-text-muted hover:bg-task-muted" onClick={onType} type="button">Type instead</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function RecorderButton({ children, label, onClick, primary = false }: Readonly<{ children: ReactNode; label: string; onClick: () => void; primary?: boolean }>) {
  return (
    <button aria-label={label} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", primary ? "bg-gold-sheen text-on-gold" : "border border-task-border text-task-text hover:bg-task-muted")} onClick={onClick} type="button">
      {children}{label}
    </button>
  );
}

function Stat({ label, tone, value }: Readonly<{ label: string; tone?: "success" | "danger" | undefined; value: number | string | undefined }>) {
  return (
    <div className="min-w-[3.25rem]">
      <dt className="text-[10px] font-medium uppercase tracking-wide text-task-text-muted">{label}</dt>
      <dd className={cn("text-sm font-semibold tabular-nums", value === undefined ? "text-task-text-muted" : tone === "danger" ? "text-task-overdue" : tone === "success" ? "text-success" : "")}>{value === undefined ? "—" : typeof value === "number" ? value.toLocaleString("en-IN") : value}</dd>
    </div>
  );
}
