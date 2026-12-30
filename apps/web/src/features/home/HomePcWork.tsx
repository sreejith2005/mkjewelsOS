import { ArrowRight, CheckCircle2, ClipboardList, ListChecks, Workflow, type LucideIcon } from "@/components/icons";
import { useEffect, useState } from "react";
import {
  PC_FOLLOW_SECTION_LABELS,
  PC_HOME_CATEGORIES,
  PC_HOME_TAB_LABELS,
  PC_HOME_TABS,
  pcWorkPath,
  type PcHomeCategory,
  type PcHomeTab,
  type PcHomeWork,
} from "@jewelos/core/pcHome";
import { fetchPcHomeWork } from "@jewelos/data/tasks/pcHome";
import { cn } from "@/lib/utils";
import { PcWorkRow } from "./pcWork/PcWorkRow";
import { useBackTab } from "@/lib/backStack";

/** Home shows both to the same people, so they come in one download. */
export { HomeTeamCheckIn } from "./HomeTeamCheckIn";

const ROW_LIMIT = 30;
export const PC_CARDS: Readonly<Record<PcHomeCategory, { title: string; short: string; icon: LucideIcon }>> = {
  checklist: { title: "Daily Checklist", short: "Checklist", icon: ListChecks },
  delegation: { title: "Delegation", short: "Delegation", icon: ClipboardList },
  fms: { title: "FMS Tasks", short: "FMS", icon: Workflow },
};

/**
 * "Your work" for a Process Coordinator (get_pc_home_work_v1, migration 0598): their own
 * work and the supervised departments' work, by tab (Today, Overdue, Pending, Overall) and type
 * (Daily Checklist, Delegation, FMS). Supervised work shows today's three follow-up slots and
 * the two follow-up actions; nothing here changes the work itself.
 */
export function HomePcWork({ onNavigate, refreshSignal, variant = "classic" }: Readonly<{ onNavigate: (path: string) => void; refreshSignal: number; variant?: "classic" | "focus" }>) {
  const [tab, setTab] = useState<PcHomeTab>("today");
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab = useBackTab("pc-home", tab, setTab, PC_HOME_TABS);
  const [category, setCategory] = useState<PcHomeCategory>("delegation");
  const [data, setData] = useState<PcHomeWork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPcHomeWork(tab, ROW_LIMIT, controller.signal)
      .then((page) => { if (!controller.signal.aborted) { setData(page); setError(null); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load your work"); });
    return () => controller.abort();
  }, [tab, refreshSignal, reload]);

  const saved = (text: string) => { setNotice({ tone: "ok", text }); setReload((value) => value + 1); };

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
          <button aria-selected={tab === id} className={cn("inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-1 text-sm transition-colors max-sm:flex-col max-sm:gap-0 max-sm:rounded-2xl max-sm:py-1 max-sm:text-[13px] sm:shrink-0 sm:px-3", tab === id ? "bg-task-bg font-semibold text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={id} onClick={() => selectTab(id)} role="tab" type="button">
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
            <span className="truncate">{PC_CARDS[id].short}</span>
            <span className="shrink-0 rounded-full bg-task-muted px-1.5 text-xs leading-5 tabular-nums">{data.categories[id].total}</span>
          </button>
        ))}
      </nav>

      <div className="grid gap-4 lg:grid-cols-3">
        {PC_HOME_CATEGORIES.map((id) => (
          <WorkCard cardClass={card} category={id} data={data} hidden={category !== id} key={id} onNavigate={onNavigate} onSaved={saved} tab={tab} />
        ))}
      </div>
    </div>
  );
}

function WorkCard({ cardClass, category, data, hidden, onNavigate, onSaved, tab }: Readonly<{
  cardClass: string; category: PcHomeCategory; data: PcHomeWork; hidden: boolean; onNavigate: (path: string) => void; onSaved: (message: string) => void; tab: PcHomeTab;
}>) {
  const meta = PC_CARDS[category]; const Icon = meta.icon; const count = data.categories[category];
  const rows = data.rows.filter((row) => row.category === category);
  const headingId = `home-pc-${category}`;
  const allPath = pcWorkPath(category, tab);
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
      {count.follow ? (
        <nav aria-label={`${meta.title}: follow-ups`} className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-task-border px-3 py-2">
          {(["1", "2", "3"] as const).map((id) => {
            const path = pcWorkPath(category, tab, id);
            return <a className="flex min-h-9 min-w-0 items-center justify-between gap-1 rounded-lg border border-task-border px-2 text-xs font-semibold hover:border-gold/40 hover:bg-gold/5" href={path} key={id} onClick={(event) => { event.preventDefault(); onNavigate(path); }}><span className="truncate">Follow-up {id}</span><span className="tabular-nums">{count.follow?.[id]}</span></a>;
          })}
          {count.mine ? <a className="col-span-3 flex min-h-9 min-w-0 items-center justify-between gap-1 rounded-lg border border-gold/40 bg-gold/5 px-2 text-xs font-semibold hover:bg-gold/10" href={pcWorkPath(category, tab, "mine")} onClick={(event) => { event.preventDefault(); onNavigate(pcWorkPath(category, tab, "mine")); }}><span className="truncate">{PC_FOLLOW_SECTION_LABELS.mine.label}</span><span className="tabular-nums">{count.mine}</span></a> : null}
        </nav>
      ) : null}
      {rows.length ? (
        <ul aria-label={meta.title} className="min-h-0 flex-1 divide-y divide-task-border overflow-y-auto">
          {rows.map((row) => <PcWorkRow key={row.work_id} onNavigate={onNavigate} onSaved={onSaved} row={row} timezone={data.timezone} today={data.today} />)}
        </ul>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-9 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-tint-green text-tint-green-ink"><CheckCircle2 aria-hidden className="size-6" /></span>
          <p className="mt-3 text-sm font-semibold">Nothing here</p>
        </div>
      )}
      {count.total > rows.length ? <p className="shrink-0 px-4 py-2 text-xs text-task-text-muted">Showing {rows.length} of {count.total}</p> : null}
      <a className="group flex min-h-11 shrink-0 items-center justify-center gap-1.5 border-t border-task-border px-4 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/5" href={allPath} onClick={(event) => { event.preventDefault(); onNavigate(allPath); }}>
        All {meta.title}<ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
      </a>
    </article>
  );
}
