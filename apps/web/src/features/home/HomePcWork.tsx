import { ArrowRight, Bell, CheckCircle2, ClipboardList, ListChecks, Workflow, type LucideIcon } from "@/components/icons";
import { useEffect, useState } from "react";
import {
  FOLLOW_UP_SLOT_LABELS,
  FOLLOW_UP_SLOTS,
  PC_HOME_CATEGORIES,
  PC_HOME_TAB_LABELS,
  PC_HOME_TABS,
  followUpSlotStates,
  pcDelayLabel,
  pcHomeRowPath,
  type FollowUpSlotState,
  type PcHomeCategory,
  type PcHomeRow,
  type PcHomeTab,
  type PcHomeWork,
} from "@jewelos/core/pcHome";
import { fetchPcHomeWork } from "@jewelos/data/tasks/pcHome";
import { recordSupervisionActivity } from "@jewelos/data/users/processCoordinators";
import { cn } from "@/lib/utils";
import { dueLabel } from "./HomeWorkCards";

const ROW_LIMIT = 30;
const SUPERVISING_PATH = "/tasks?view=supervising";
const CARDS: Readonly<Record<PcHomeCategory, { title: string; short: string; icon: LucideIcon }>> = {
  checklist: { title: "Daily Checklist", short: "Checklist", icon: ListChecks },
  delegation: { title: "Delegation", short: "Delegation", icon: ClipboardList },
  fms: { title: "FMS Tasks", short: "FMS", icon: Workflow },
};
const SLOT_LETTER: Readonly<Record<string, string>> = { morning: "M", afternoon: "A", evening: "E" };
const SLOT_STATE_LABEL: Readonly<Record<FollowUpSlotState, string>> = { done: "followed up", now: "due now", missed: "missed", later: "later today", none: "not needed" };
const SLOT_CLASS: Readonly<Record<FollowUpSlotState, string>> = {
  done: "border-success/40 bg-tint-green text-tint-green-ink",
  now: "border-gold bg-tint-gold text-tint-gold-ink",
  missed: "border-task-overdue/40 bg-tint-rose text-tint-rose-ink",
  later: "border-task-border text-task-text-muted",
  none: "border-dashed border-task-border text-task-text-muted/50",
};

/**
 * "Your work" for a Process Coordinator (get_pc_home_work_v1, migration 0598): their own
 * work and the supervised departments' work, by tab (Today, Overdue, Pending, Overall) and type
 * (Daily Checklist, Delegation, FMS). Supervised work shows today's three follow-up slots and
 * the two follow-up actions; nothing here changes the work itself.
 */
export function HomePcWork({ onNavigate, refreshSignal, variant = "classic" }: Readonly<{ onNavigate: (path: string) => void; refreshSignal: number; variant?: "classic" | "focus" }>) {
  const [tab, setTab] = useState<PcHomeTab>("today");
  const [category, setCategory] = useState<PcHomeCategory>("delegation");
  const [data, setData] = useState<PcHomeWork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPcHomeWork(tab, ROW_LIMIT, controller.signal)
      .then((page) => { if (!controller.signal.aborted) { setData(page); setError(null); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load your work"); });
    return () => controller.abort();
  }, [tab, refreshSignal, reload]);

  const act = async (row: PcHomeRow, action: "follow_up" | "reminder") => {
    const work = row.task_id ? { taskId: row.task_id } : row.stage_id ? { stageId: row.stage_id } : null;
    if (!work) return;
    setBusy(`${row.work_id}:${action}`); setNotice(null);
    try {
      await recordSupervisionActivity(work, { action });
      setNotice({ tone: "ok", text: action === "follow_up" ? `Followed up: ${row.title}` : `Reminder sent: ${row.title}` });
      setReload((value) => value + 1);
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Could not save the follow-up" });
    } finally {
      setBusy(null);
    }
  };

  const card = variant === "focus" ? "focus-inset rounded-2xl" : "ds-card";
  if (!data) {
    return error
      ? <p className="rounded-xl border border-dashed border-task-border px-4 py-6 text-center text-sm text-task-text-muted" role="alert">{error} <button className="font-semibold text-gold-secondary underline" onClick={() => setReload((value) => value + 1)} type="button">Try again</button></p>
      : <div aria-label="Loading your work" className="skeleton h-72 rounded-2xl" role="status" />;
  }
  const s = data.summary;
  const figures: ReadonlyArray<{ label: string; value: string; tone?: "bad" | "good" | "warn" }> = [
    { label: "Total", value: String(s.total) },
    { label: "On time", value: String(s.on_time), tone: "good" },
    { label: "Delayed", value: String(s.late), ...(s.late ? { tone: "warn" as const } : {}) },
    { label: "Pending", value: String(s.pending) },
    { label: "Overdue", value: String(s.overdue), ...(s.overdue ? { tone: "bad" as const } : {}) },
    { label: "Follow-ups", value: `${data.slots.done}/${data.slots.due}`, ...(data.slots.due > data.slots.done ? { tone: "warn" as const } : {}) },
  ];

  return (
    <div className="space-y-3">
      <div aria-label="Show work" className="grid grid-cols-4 rounded-[1.375rem] bg-task-muted p-1 ring-1 ring-inset ring-task-border sm:inline-flex sm:gap-1" role="tablist">
        {PC_HOME_TABS.map((id) => (
          <button aria-selected={tab === id} className={cn("inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-1 text-sm transition-colors sm:shrink-0 sm:px-3", tab === id ? "bg-task-bg font-semibold text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={id} onClick={() => setTab(id)} role="tab" type="button">
            {PC_HOME_TAB_LABELS[id]}
            <span className={cn("rounded-full px-1.5 text-xs tabular-nums", id === "overdue" && data.tabs.overdue ? "bg-tint-rose text-tint-rose-ink" : "bg-task-muted")}>{data.tabs[id]}</span>
          </button>
        ))}
      </div>

      <dl aria-label="Today" className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {figures.map((figure) => (
          <div className={cn("flex flex-col-reverse px-3 py-2", card)} key={figure.label}>
            <dt className="text-xs font-medium text-task-text-muted">{figure.label}</dt>
            <dd className={cn("text-lg font-semibold tabular-nums", figure.tone === "bad" && "text-task-overdue", figure.tone === "warn" && "text-task-warning", figure.tone === "good" && "text-success")}>{figure.value}</dd>
          </div>
        ))}
      </dl>

      {notice ? <p className={cn("rounded-xl px-3 py-2 text-sm", notice.tone === "ok" ? "bg-tint-green text-tint-green-ink" : "bg-tint-rose text-tint-rose-ink")} role="status">{notice.text}</p> : null}

      <nav aria-label="Work type" className={cn("grid grid-cols-3 gap-1 p-1 lg:hidden", card)}>
        {PC_HOME_CATEGORIES.map((id) => (
          <button aria-current={category === id ? "true" : undefined} className={cn("flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 text-[13px] font-semibold transition-colors", category === id ? "bg-gold/15 text-task-text ring-1 ring-gold/40" : "text-task-text-muted")} key={id} onClick={() => setCategory(id)} type="button">
            <span className="truncate">{CARDS[id].short}</span>
            <span className="shrink-0 rounded-full bg-task-muted px-1.5 text-xs leading-5 tabular-nums">{data.categories[id].total}</span>
          </button>
        ))}
      </nav>

      <div className="grid gap-4 lg:grid-cols-3">
        {PC_HOME_CATEGORIES.map((id) => (
          <WorkCard busy={busy} cardClass={card} category={id} data={data} hidden={category !== id} key={id} onAct={act} onNavigate={onNavigate} />
        ))}
      </div>
    </div>
  );
}

function WorkCard({ busy, cardClass, category, data, hidden, onAct, onNavigate }: Readonly<{
  busy: string | null; cardClass: string; category: PcHomeCategory; data: PcHomeWork; hidden: boolean;
  onAct: (row: PcHomeRow, action: "follow_up" | "reminder") => void; onNavigate: (path: string) => void;
}>) {
  const meta = CARDS[category]; const Icon = meta.icon; const count = data.categories[category];
  const rows = data.rows.filter((row) => row.category === category);
  const headingId = `home-pc-${category}`;
  return (
    <article aria-labelledby={headingId} className={cn("flex h-[30rem] min-w-0 flex-col overflow-hidden", cardClass, hidden && "hidden lg:flex")}>
      <header className="flex shrink-0 items-center gap-3 border-b border-task-border px-4 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-tint-gold text-tint-gold-ink ring-1 ring-gold/20"><Icon aria-hidden className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-extrabold tracking-[-0.02em]" id={headingId}>{meta.title}</h3>
          {count.overdue ? <p className="text-xs font-semibold text-task-overdue">{count.overdue} overdue</p> : null}
        </div>
        <span className="shrink-0 rounded-full bg-task-muted px-2.5 py-1 text-sm font-semibold tabular-nums">{count.total}</span>
      </header>
      {rows.length ? (
        <ul aria-label={meta.title} className="min-h-0 flex-1 divide-y divide-task-border overflow-y-auto">
          {rows.map((row) => <Row busy={busy} data={data} key={row.work_id} onAct={onAct} onNavigate={onNavigate} row={row} />)}
        </ul>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-9 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-tint-green text-tint-green-ink"><CheckCircle2 aria-hidden className="size-6" /></span>
          <p className="mt-3 text-sm font-semibold">Nothing here</p>
        </div>
      )}
      {count.total > rows.length ? <p className="shrink-0 px-4 py-2 text-xs text-task-text-muted">Showing {rows.length} of {count.total}</p> : null}
      <button className="group flex min-h-11 shrink-0 items-center justify-center gap-1.5 border-t border-task-border px-4 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/5" onClick={() => onNavigate(SUPERVISING_PATH)} type="button">
        Supervising<ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
      </button>
    </article>
  );
}

function Row({ busy, data, onAct, onNavigate, row }: Readonly<{ busy: string | null; data: PcHomeWork; onAct: (row: PcHomeRow, action: "follow_up" | "reminder") => void; onNavigate: (path: string) => void; row: PcHomeRow }>) {
  const path = pcHomeRowPath(row);
  const delay = pcDelayLabel(row);
  const done = row.bucket === "done";
  const states = row.supervised && !done ? followUpSlotStates(row, data.today, data.timezone) : null;
  const tone = done ? (row.result === "late" ? "bg-task-warning" : "bg-success") : row.bucket === "overdue" ? "bg-task-overdue" : row.priority === "high" ? "bg-task-warning" : "bg-gold";
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone)} />
        <div className="min-w-0 flex-1">
          <a className="block break-words text-[15px] font-semibold leading-snug hover:underline" href={path} onClick={(event) => { event.preventDefault(); onNavigate(path); }}>{row.title}</a>
          <p className="mt-0.5 truncate text-[13px] text-task-text-muted">
            {row.mine ? "You" : row.doer_names ?? "Unassigned"} · {done ? `Done ${dueLabel(row.done_at, data.timezone)}` : row.due ? `Due ${dueLabel(row.due, data.timezone)}` : "No due date"}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {delay ? <span className="rounded-full bg-task-overdue/10 px-2 py-0.5 text-xs font-semibold text-task-overdue">{delay}</span> : null}
            {done ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", row.result === "late" ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-green text-tint-green-ink")}>{row.result === "late" ? "Delayed" : row.result === "on_time" ? "On time" : "Done"}</span> : null}
            {row.priority === "high" && !done ? <span className="rounded-full bg-task-warning/10 px-2 py-0.5 text-xs font-semibold text-task-warning">High priority</span> : null}
          </div>
          {states ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span aria-label="Follow-ups today" className="inline-flex gap-1" role="group">
                {FOLLOW_UP_SLOTS.map((slot) => (
                  <span aria-label={`${FOLLOW_UP_SLOT_LABELS[slot]}: ${SLOT_STATE_LABEL[states[slot]]}`} className={cn("inline-flex size-7 items-center justify-center rounded-full border text-xs font-bold", SLOT_CLASS[states[slot]])} key={slot} role="img" title={`${FOLLOW_UP_SLOT_LABELS[slot]}: ${SLOT_STATE_LABEL[states[slot]]}`}>{SLOT_LETTER[slot]}</span>
                ))}
              </span>
              <button className="inline-flex min-h-8 items-center gap-1 rounded-full border border-gold/40 px-3 text-xs font-semibold text-gold-secondary transition-colors hover:bg-gold/10 disabled:opacity-50" disabled={busy !== null} onClick={() => onAct(row, "follow_up")} type="button">
                <CheckCircle2 aria-hidden className="size-3.5" />{busy === `${row.work_id}:follow_up` ? "Saving…" : "Followed up"}
              </button>
              <button aria-label={`Send reminder: ${row.title}`} className="inline-flex size-8 items-center justify-center rounded-full border border-task-border text-task-text-muted transition-colors hover:border-gold/40 hover:text-gold-secondary disabled:opacity-50" disabled={busy !== null} onClick={() => onAct(row, "reminder")} title="Send reminder" type="button">
                <Bell aria-hidden className="size-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}
