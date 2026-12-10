import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Loader2, Mic, MoreHorizontal, Pause, Play, Plus, Settings2, Square, UserMinus, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import {
  HOME_DELEGATION_COUNT_RANGES,
  formatTaskPerformanceScore,
  homeDelegationStats,
  movePinnedPerson,
  type HomeDelegationCountRange,
} from "@jewelos/core";
import { loadHomeDelegationCounts, loadHomePinnedEmployees, saveHomePinnedEmployees, type HomeDelegationCountRow, type HomePinnedEmployee } from "@jewelos/data/tasks/homePins";
import type { UserProfile } from "@/types";
import { Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { lazyPage } from "@/lib/lazyPage";
import { VOICE_NOTE_MAX_SECONDS, useVoiceRecorder, type VoiceRecorder } from "@/features/voice/useVoiceRecorder";
import { interpretTaskVoiceNote, interpretTaskVoiceText, type VoiceTaskInterpretation } from "@/features/tasks/voiceApi";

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
 * Home quick delegation: the leader's own pinned people as compact cards, each
 * with today's (or this week's / month's) task summary, "Voice task" and
 * "Assign task". "Assign task" opens the existing Tasks composer with that
 * person already chosen; "Voice task" records
 * straight away for that person; the note is interpreted by the existing
 * interpret-task-voice function and opens in the Tasks composer as a preview,
 * already assigned to that person. Nothing is saved until Assign is pressed,
 * through the same audited task RPC as the Tasks page.
 *
 * "+ Add employee" opens the pin manager (search, add, reorder, remove); each
 * card's menu moves it or removes it from the list through the same audited
 * save_home_pinned_employees RPC.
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
  const [range, setRange] = useState<HomeDelegationCountRange>("overall");
  const [progress, setProgress] = useState<ReadonlyMap<string, HomeDelegationCountRow> | null>(null);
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
    loadHomeDelegationCounts(range)
      .then((result) => { if (active) setProgress(result); })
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
    liveText: { send: interpretTaskVoiceText },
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
  // A new task shows at once: a toast names the person and the counts reload.
  // The composer brings connected Google Calendars up to date.
  const created = useCallback(() => {
    const personId = preview?.personId;
    const name = pins?.find((person) => person.id === personId)?.name;
    setPreview(null); setComposerLoading(false); setProgressGeneration((value) => value + 1);
    toast.success(name ? `Task assigned to ${name}.` : "Task assigned.");
  }, [preview?.personId, pins]);
  const chooseMic = (id: string) => { setMicId(id); storeMic(id); };
  const [savingOrder, setSavingOrder] = useState(false);
  // Moves or removes one person and saves the whole list; the server validates it again.
  const saveOrder = async (next: readonly HomePinnedEmployee[], done: string) => {
    const previous = pins;
    setPins(next);
    setSavingOrder(true);
    try {
      await saveHomePinnedEmployees(next.map((person) => person.id));
      toast.success(done);
    } catch {
      setPins(previous);
      toast.error("Your list could not be saved. Try again.");
    } finally {
      setSavingOrder(false);
    }
  };
  const movePerson = (id: string, step: -1 | 1) => {
    if (!pins) return;
    const order = movePinnedPerson(pins.map((person) => person.id), id, step);
    const byId = new Map(pins.map((person) => [person.id, person]));
    const name = byId.get(id)?.name ?? "Person";
    void saveOrder(order.map((key) => byId.get(key)).filter((person): person is HomePinnedEmployee => Boolean(person)), `${name} moved ${step < 0 ? "up" : "down"}.`);
  };
  const removePerson = (id: string) => {
    if (!pins) return;
    const name = pins.find((person) => person.id === id)?.name ?? "Person";
    void saveOrder(pins.filter((person) => person.id !== id), `${name} removed from Quick delegation.`);
  };

  return (
    <section aria-labelledby="home-delegation-heading" className="ds-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-task-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold" id="home-delegation-heading">Quick delegation</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">{canVoice ? "Say a task or type it for one of your people. You check it before it is assigned." : "Assign a task to one of your people. You check it before it is assigned."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div aria-label="Count period" className="flex w-full rounded-full border border-task-border bg-task-muted p-0.5 sm:w-auto" role="group">
            {HOME_DELEGATION_COUNT_RANGES.map((option) => (
              <button aria-pressed={range === option.id} className={cn("min-h-9 flex-1 whitespace-nowrap rounded-full px-2 text-xs font-semibold transition-colors sm:flex-none sm:px-3", range === option.id ? "bg-gold-sheen text-on-gold" : "text-task-text-muted hover:text-task-text")} key={option.id} onClick={() => setRange(option.id)} type="button">{option.label}</button>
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
          <button aria-label="Manage people" className="inline-flex size-9 items-center justify-center rounded-full border border-task-border text-task-text hover:border-gold/40 hover:bg-gold/5" disabled={busy || savingOrder} onClick={() => setManaging(true)} title="Manage people: reorder or remove" type="button"><Settings2 aria-hidden className="size-4" /></button>
          <button className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-gold-sheen px-3.5 text-xs font-semibold text-on-gold shadow-gold hover:brightness-105" disabled={busy || savingOrder} onClick={() => setManaging(true)} type="button"><Plus aria-hidden className="size-4" />Add employee</button>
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
          <button className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-gold-sheen px-4 text-sm font-semibold text-on-gold shadow-gold" onClick={() => setManaging(true)} type="button"><Plus aria-hidden className="size-4" />Add employee</button>
        </div>
      ) : (
        <>
          {progressFailed ? <p className="border-b border-task-border px-4 py-2 text-xs text-task-text-muted">Task counts are unavailable right now. You can still assign by voice.</p> : null}
          <div aria-hidden className="hidden items-center gap-3 border-b border-task-border bg-task-muted/60 px-4 py-2 text-[10px] font-semibold uppercase tracking-wide text-task-text-muted xl:flex">
            <span className="min-w-0 flex-1">Person</span>
            <span className="grid w-[30rem] shrink-0 grid-cols-7 text-center"><span>Tasks</span><span>Pending</span><span>Done</span><span>Overdue</span><span>Done %</span><span>Delay %</span><span>Not done %</span></span>
            <span className="w-[8.875rem] shrink-0 text-right">Assign</span>
          </div>
          <ul aria-label="Pinned people" className="divide-y divide-task-border">
            {pins.map((person, index) => (
              <DelegationRow
                active={recordingFor === person.id}
                canVoice={canVoice}
                disabled={(busy && recordingFor !== person.id) || savingOrder}
                first={index === 0}
                key={person.id}
                last={index === pins.length - 1}
                onMove={(step) => movePerson(person.id, step)}
                onRemove={() => removePerson(person.id)}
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

function DelegationRow({ active, canVoice, disabled, first, last, onCancel, onMic, onMove, onOpen, onPause, onRemove, onResume, onStop, onType, person, progress, recorder }: Readonly<{
  active: boolean;
  canVoice: boolean;
  disabled: boolean;
  first: boolean;
  last: boolean;
  onCancel: () => void;
  onMic: () => void;
  onMove: (step: -1 | 1) => void;
  onOpen: () => void;
  onPause: () => void;
  onRemove: () => void;
  onResume: () => void;
  onStop: () => void;
  onType: () => void;
  person: HomePinnedEmployee;
  /** undefined: counts not shown for this person; null: no work in the period. */
  progress: HomeDelegationCountRow | null | undefined;
  recorder: RecorderView | null;
}>) {
  const stats = progress === undefined ? null : homeDelegationStats(progress ? { assigned: progress.assigned, completed: progress.completed, remaining: progress.pending, overdue: progress.overdue, on_time_completed: progress.on_time } : null);
  const subtitle = [person.departmentName, person.designation].filter(Boolean).join(" · ") || person.branchName;
  const state = active ? recorder?.state ?? "idle" : "idle";
  const recording = state === "recording" || state === "paused";
  const elapsed = recorder ? VOICE_NOTE_MAX_SECONDS - recorder.secondsLeft : 0;
  const percent = stats?.completionPercent ?? null;
  return (
    <li className={cn("px-4 py-3", active && "bg-gold/5")}>
      {/* Phones: name and menu, then the figures, then Voice task / Type task across the card.
          From sm: name, mic, +, menu on one line with the figures under them; from xl: one row. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 xl:flex-nowrap">
        <button aria-label={`Open ${person.name}'s report`} className="group order-1 flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left" onClick={onOpen} type="button">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-sm font-semibold text-gold-secondary">{initials(person.name)}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 text-sm font-semibold"><span className="line-clamp-2 break-words sm:truncate">{person.name}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted group-hover:text-gold-secondary" /></span>
            <span className="block truncate text-xs text-task-text-muted">{subtitle}</span>
          </span>
        </button>
        <dl aria-label={`${person.name} task counts`} className="order-3 grid w-full grid-cols-12 gap-y-2 text-center sm:order-5 lg:grid-cols-7 xl:order-2 xl:w-[30rem] xl:shrink-0">
          <Stat label="Tasks" span={3} value={stats?.assigned} />
          <Stat label="Pending" span={3} value={stats?.pending} />
          <Stat label="Done" span={3} tone={stats?.completed ? "success" : undefined} value={stats?.completed} />
          <Stat label="Overdue" span={3} tone={stats?.overdue ? "danger" : undefined} value={stats?.overdue} />
          <Stat label="Done %" span={4} value={stats ? percent === null ? "—" : `${percent}%` : undefined} />
          <Stat hint="On time ÷ completed × 100 − 100" label="Delay %" span={4} tone={stats?.delayedScore ? "danger" : undefined} value={stats ? stats.delayedScore === null ? "—" : formatTaskPerformanceScore(stats.delayedScore) : undefined} />
          <Stat hint="Completed ÷ tasks × 100 − 100" label="Not done %" span={4} value={stats ? stats.pendingScore === null ? "—" : formatTaskPerformanceScore(stats.pendingScore) : undefined} />
        </dl>
        <div className="order-4 flex w-full items-center gap-2 sm:order-2 sm:w-auto sm:shrink-0 sm:gap-1.5 xl:order-3">
          {canVoice ? (
            <button aria-label={`Record a task for ${person.name}`} className={cn("flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition sm:w-11 sm:flex-none sm:px-0", recording ? "bg-danger/15 text-danger" : "bg-gold-sheen text-on-gold shadow-gold hover:brightness-105", disabled && "opacity-40")} disabled={disabled || (active && state !== "idle")} onClick={onMic} title={`Record a task for ${person.name}`} type="button">
              {active && (state === "starting" || state === "processing") ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Mic aria-hidden className="size-5" />}
              <span aria-hidden className="sm:hidden">Voice task</span>
            </button>
          ) : null}
          <button aria-label={`Assign a task to ${person.name}`} className={cn("flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-task-border px-4 text-sm font-semibold text-task-text transition hover:border-gold/40 hover:bg-gold/5 sm:w-11 sm:flex-none sm:px-0", disabled && "opacity-40")} disabled={disabled} onClick={onType} title={`Type a task for ${person.name}`} type="button">
            <Plus aria-hidden className="size-5" />
            <span aria-hidden className="sm:hidden">Type task</span>
          </button>
        </div>
        <div className="order-2 shrink-0 sm:order-3 xl:order-4">
          <CardMenu disabled={disabled || state !== "idle"} first={first} last={last} name={person.name} onMove={onMove} onRemove={onRemove} />
        </div>
      </div>
      {stats === null ? <p className="mt-1 pl-[3.25rem] text-xs text-task-text-muted">Counts show only for people in your Task Control scope</p> : null}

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
          {recording ? <p className="mt-2 text-xs text-task-text-muted">Say what to do, the details, and by when, then press Done.</p> : null}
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

/** Move earlier / later or remove from the list, without opening the manager. */
function CardMenu({ disabled, first, last, name, onMove, onRemove }: Readonly<{ disabled: boolean; first: boolean; last: boolean; name: string; onMove: (step: -1 | 1) => void; onRemove: () => void }>) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const choose = (action: () => void) => { setOpen(false); action(); };
  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-task-muted disabled:opacity-40";
  return (
    <div className="relative shrink-0" ref={ref}>
      <button aria-expanded={open} aria-haspopup="menu" aria-label={`More for ${name}`} className="flex size-11 items-center sm:size-9 justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text disabled:opacity-40" disabled={disabled} onClick={() => setOpen((value) => !value)} type="button">
        <MoreHorizontal aria-hidden className="size-4" />
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-52 rounded-xl border border-task-border bg-task-bg p-1 shadow-lift" role="menu">
          <button className={item} disabled={first} onClick={() => choose(() => onMove(-1))} role="menuitem" type="button"><ArrowUp aria-hidden className="size-4" />Move up</button>
          <button className={item} disabled={last} onClick={() => choose(() => onMove(1))} role="menuitem" type="button"><ArrowDown aria-hidden className="size-4" />Move down</button>
          <button className={cn(item, "text-task-overdue hover:bg-task-overdue/10")} onClick={() => choose(onRemove)} role="menuitem" type="button"><UserMinus aria-hidden className="size-4" />Remove from list</button>
        </div>
      ) : null}
    </div>
  );
}

function RecorderButton({ children, label, onClick, primary = false }: Readonly<{ children: ReactNode; label: string; onClick: () => void; primary?: boolean }>) {
  return (
    <button aria-label={label} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", primary ? "bg-gold-sheen text-on-gold" : "border border-task-border text-task-text hover:bg-task-muted")} onClick={onClick} type="button">
      {children}{label}
    </button>
  );
}

/** `span`: columns of the 12-column grid used below lg (four counts in the first line, the three scores in the second). */
function Stat({ hint, label, span, tone, value }: Readonly<{ hint?: string; label: string; span: 3 | 4; tone?: "success" | "danger" | undefined; value: number | string | undefined }>) {
  return (
    <div className={cn("min-w-0 lg:col-span-1", span === 3 ? "col-span-3" : "col-span-4")} title={hint}>
      <dt className="text-[10px] font-medium uppercase tracking-wide text-task-text-muted xl:sr-only">{label}</dt>
      <dd className={cn("text-sm font-semibold tabular-nums", value === undefined ? "text-task-text-muted" : tone === "danger" ? "text-task-overdue" : tone === "success" ? "text-success" : "")}>{value === undefined ? "—" : typeof value === "number" ? value.toLocaleString("en-IN") : value}</dd>
    </div>
  );
}
