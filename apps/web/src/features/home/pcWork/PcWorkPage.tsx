import { ArrowLeft, Search } from "@/components/icons";
import { useEffect, useState } from "react";
import {
  PC_HOME_CATEGORIES,
  PC_HOME_TAB_LABELS,
  PC_HOME_TABS,
  parsePcWorkSearch,
  pcWorkPath,
  type PcHomeRow,
  type PcWorkList,
} from "@jewelos/core/pcHome";
import { fetchPcWorkList } from "@jewelos/data/tasks/pcHome";
import { cn } from "@/lib/utils";
import { PC_CARDS } from "../HomePcWork";
import { PcWorkRow } from "./PcWorkRow";
import { stepBackOr } from "@/lib/backStack";

const PAGE = 50;
const pill = (active: boolean) => cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors",
  active ? "border-gold bg-gold/15 font-semibold text-task-text" : "border-task-border bg-task-bg text-task-text-muted hover:text-task-text");
const count = (n: number, overdue: number) => <span className={cn("rounded-full px-1.5 text-xs tabular-nums", overdue ? "bg-tint-rose text-tint-rose-ink" : "bg-task-muted")}>{n}</span>;

/**
 * A Process Coordinator's "All" list for one work type (migration 0599), opened from the Home cards:
 * Today, Overdue, Pending and Overall; FMS work by workflow and then by step; everything by person.
 * Each row has the same follow-ups and actions as on Home.
 */
export function PcWorkPage({ onNavigate, search }: Readonly<{ onNavigate: (path: string) => void; search: string }>) {
  const { category, view } = parsePcWorkSearch(search);
  const [flow, setFlow] = useState<string | undefined>();
  const [stage, setStage] = useState<string | undefined>();
  const [doer, setDoer] = useState<string | undefined>();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<PcWorkList | null>(null);
  const [rows, setRows] = useState<PcHomeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { setFlow(undefined); setStage(undefined); setDoer(undefined); }, [category]);
  useEffect(() => { const timer = window.setTimeout(() => setQuery(text), 300); return () => window.clearTimeout(timer); }, [text]);
  const filter = { category, view, flow_id: flow, stage_key: stage, doer_id: doer, query };
  const key = JSON.stringify(filter);
  useEffect(() => {
    const controller = new AbortController();
    fetchPcWorkList(filter, { offset: 0, limit: PAGE }, controller.signal)
      .then((list) => { if (!controller.signal.aborted) { setData(list); setRows(list.rows); setError(null); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the list"); });
    return () => controller.abort();
    // The filter is captured by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const more = async () => {
    setLoadingMore(true);
    try { const list = await fetchPcWorkList(filter, { offset: rows.length, limit: PAGE }); setRows((old) => [...old, ...list.rows]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load more"); }
    finally { setLoadingMore(false); }
  };
  const go = (path: string) => onNavigate(path);
  const meta = PC_CARDS[category];

  return (
    <section aria-labelledby="pc-work-heading" className="space-y-4 text-task-text">
      <header className="flex flex-wrap items-center gap-3">
        <button aria-label="Back to Home" className="inline-flex size-10 items-center justify-center rounded-full border border-task-border hover:bg-task-muted" onClick={() => stepBackOr(() => go("/"))} type="button"><ArrowLeft aria-hidden className="size-5" /></button>
        <h1 className="min-w-0 flex-1 text-2xl font-semibold tracking-tight" id="pc-work-heading">{meta.title}</h1>
        <nav aria-label="Work type" className="grid w-full grid-cols-3 rounded-full border border-task-border bg-task-bg p-0.5 sm:inline-flex sm:w-auto">
          {PC_HOME_CATEGORIES.map((id) => (
            <button aria-current={id === category ? "true" : undefined} className={cn("min-h-9 rounded-full px-3 text-sm font-semibold", id === category ? "bg-gold-sheen text-on-gold" : "text-task-text-muted")} key={id} onClick={() => go(pcWorkPath(id, view))} type="button">{PC_CARDS[id].short}</button>
          ))}
        </nav>
      </header>

      <div aria-label="Show work" className="grid grid-cols-4 border-b border-task-border sm:flex sm:gap-1" role="tablist">
        {PC_HOME_TABS.map((id) => (
          <button aria-selected={view === id} className={cn("-mb-px inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 border-b-2 px-1 text-sm sm:px-3", view === id ? "border-gold font-semibold" : "border-transparent text-task-text-muted hover:text-task-text")} key={id} onClick={() => go(pcWorkPath(category, id))} role="tab" type="button">
            {PC_HOME_TAB_LABELS[id]}{data ? count(data.tabs[id], id === "overdue" ? data.tabs.overdue : 0) : null}
          </button>
        ))}
      </div>

      {category === "fms" && data?.flows.length ? (
        <div className="space-y-2">
          <div aria-label="Workflow" className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group">
            <button aria-pressed={!flow} className={pill(!flow)} onClick={() => { setFlow(undefined); setStage(undefined); }} type="button">All workflows</button>
            {data.flows.map((f) => <button aria-pressed={flow === f.id} className={pill(flow === f.id)} key={f.id} onClick={() => { setFlow(f.id); setStage(undefined); }} type="button">{f.name}{count(f.total, f.overdue)}</button>)}
          </div>
          {flow && data.stages.length ? (
            <div aria-label="Step" className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group">
              <button aria-pressed={!stage} className={pill(!stage)} onClick={() => setStage(undefined)} type="button">All steps</button>
              {data.stages.map((st) => <button aria-pressed={stage === st.key} className={pill(stage === st.key)} key={st.key} onClick={() => setStage(st.key)} type="button">{st.name}{count(st.total, st.overdue)}</button>)}
            </div>
          ) : null}
        </div>
      ) : null}

      {data?.people.length ? (
        <div aria-label="Person" className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group">
          <button aria-pressed={!doer} className={pill(!doer)} onClick={() => setDoer(undefined)} type="button">Everyone</button>
          {data.people.map((p) => (
            <button aria-pressed={doer === p.id} className={pill(doer === p.id)} key={p.id} onClick={() => setDoer(doer === p.id ? undefined : p.id)} title={`${p.total} tasks, ${p.overdue} overdue, ${p.followed_today} followed up today`} type="button">
              {p.name}{count(p.total, p.overdue)}
            </button>
          ))}
        </div>
      ) : null}

      <label className="relative block max-w-md">
        <span className="sr-only">Search</span>
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
        <input className="task-field min-h-10 w-full pl-9 text-sm" onChange={(event) => setText(event.target.value)} placeholder="Search tasks or people" type="search" value={text} />
      </label>

      {notice ? <p className="rounded-xl bg-tint-green px-3 py-2 text-sm text-tint-green-ink" role="status">{notice}</p> : null}
      {error ? <p className="rounded-xl bg-tint-rose px-3 py-2 text-sm text-tint-rose-ink" role="alert">{error}</p> : null}

      {!data ? <div aria-label="Loading" className="skeleton h-72 rounded-2xl" role="status" /> : !data.isCoordinator ? (
        <p className="rounded-xl border border-dashed border-task-border px-4 py-8 text-center text-sm text-task-text-muted">This list is for Process Coordinators.</p>
      ) : (
        <div className="ds-card overflow-hidden">
          <p className="border-b border-task-border px-4 py-2 text-xs text-task-text-muted">{data.total} {data.total === 1 ? "task" : "tasks"}</p>
          {rows.length ? (
            <ul aria-label={meta.title} className="divide-y divide-task-border">
              {rows.map((row) => <PcWorkRow key={row.work_id} onNavigate={onNavigate} onSaved={(message) => { setNotice(message); setReload((value) => value + 1); }} row={row} timezone={data.timezone} today={data.today} />)}
            </ul>
          ) : <p className="px-4 py-10 text-center text-sm text-task-text-muted">Nothing here</p>}
          {rows.length < data.total ? (
            <button className="flex min-h-11 w-full items-center justify-center border-t border-task-border text-sm font-semibold text-gold-secondary hover:bg-gold/5 disabled:opacity-50" disabled={loadingMore} onClick={() => void more()} type="button">
              {loadingMore ? "Loading…" : `Show more (${data.total - rows.length} left)`}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
