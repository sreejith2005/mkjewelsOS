import { useState } from "react";
import { Mic } from "lucide-react";
import {
  callInterestLabel, callOutcomeLabel, callPartyName, crmCustomerPath, insightInterestLabel,
  type CallFilters, type CallInsightRow, type CallInsights, type CallInsightsSetup,
} from "@jewelos/core";
import { callRecordingPlayUrl, loadCallInsights, loadCallInsightsSetup } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Pager, Panel, Pill, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { indiaToday, useServerRead } from "@/features/crm/CrmShared";

const PAGE = 50;
type Show = "highlighted" | "interested" | "differs" | "unsaved" | "all";

function daysAgo(days: number): string {
  const today = new Date(`${indiaToday()}T12:00:00+05:30`);
  return new Date(today.getTime() - days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

const INTEREST_TONE = { hot: "success", warm: "gold", cold: "muted", not_interested: "danger", unknown: "muted" } as const;

/**
 * Call insights (migration 0590, "See call insights": Super Admin by default). Recordings are turned into text and read
 * by fixed rules (interested or not, a visit and when, call back, wrong number); nothing here changes what the caller
 * saved. Highlighted: the reading says interested, it differs from the caller's sheet, or the caller filled nothing.
 */
export function CallInsightsView({ navigate }: { navigate: (to: string) => void }) {
  const [round, setRound] = useState(0);
  const setup = useServerRead(() => loadCallInsightsSetup(), [round]);
  const [show, setShow] = useState<Show>("highlighted");
  const [filters] = useState<CallFilters>({ from: daysAgo(29), to: indiaToday() });
  const [page, setPage] = useState(0);
  const insights = useServerRead(() => loadCallInsights({ ...filters, show }, page * PAGE, PAGE), [show, page, round]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = setup.data as CallInsightsSetup | null;
  const data = insights.data as CallInsights | null;

  const toggle = async (enabled: boolean) => {
    setBusy(true); setError(null);
    try { await loadCallInsightsSetup(enabled); setRound((value) => value + 1); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      {setup.error && !state ? <ErrorPanel message={setup.error} onRetry={setup.reload} /> : !state ? <SkeletonRows label="Loading" rows={2} /> : (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-task-border p-3" data-testid="insights-setup">
          <span className="min-w-0 flex-1 text-sm text-task-text">
            <span className="font-semibold">Recording reading {state.enabled ? "is on" : "is off"}</span>
            <span className="block text-xs text-task-text-muted">
              {[state.counts.pending ? `${state.counts.pending} waiting` : null, state.counts.done ? `${state.counts.done} read` : null,
                state.counts.failed ? `${state.counts.failed} could not be read` : null, state.counts.skipped ? `${state.counts.skipped} left out` : null].filter(Boolean).join(" · ") || "Answered calls of 15 seconds or more with a recording are read."}
            </span>
          </span>
          <Button className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void toggle(!state.enabled)} type="button" variant={state.enabled ? "ghost" : "primary"}>
            {busy ? "Saving…" : state.enabled ? "Switch off" : "Switch on"}
          </Button>
        </div>
      )}
      {error ? <ErrorPanel message={error} /> : null}

      <Segmented label="Calls shown" onChange={(value) => { setShow(value); setPage(0); }} options={[
        { value: "highlighted", label: "Highlighted", count: data?.counts.highlighted }, { value: "interested", label: "Interested", count: data?.counts.interested },
        { value: "differs", label: "Differs from sheet", count: data?.counts.differs }, { value: "unsaved", label: "Not filled in", count: data?.counts.unsaved },
        { value: "all", label: "All", count: data?.counts.all },
      ]} value={show} />

      <Panel count={data?.total} title="Last 30 days">
        {insights.error && !data ? <ErrorPanel message={insights.error} onRetry={insights.reload} />
          : !data ? <SkeletonRows label="Loading the readings" rows={5} />
          : !data.rows.length ? <EmptyState title="No calls here">{state?.enabled ? "Recordings are read every few minutes." : "Switch recording reading on to see what calls say."}</EmptyState>
          : <ul className="divide-y divide-task-border">{data.rows.map((row) => <InsightRow key={row.call.id} navigate={navigate} row={row} />)}</ul>}
        {data && data.total > PAGE ? <Pager label="Insight pages" loading={insights.loading} onPage={setPage} page={page} size={PAGE} total={data.total} /> : null}
      </Panel>
    </div>
  );
}

function InsightRow({ row, navigate }: { row: CallInsightRow; navigate: (to: string) => void }) {
  const { call, ai } = row;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const play = async () => {
    if (!call.recording_path) return;
    try { setUrl(await callRecordingPlayUrl(call.recording_path)); } catch (caught) { setError(errorMessage(caught)); }
  };
  const interest = ai.interest ?? "unknown";
  const clientCode = call.client?.code ?? null;
  return (
    <li className={cn("py-3", (row.differs || row.unsaved) && "-mx-2 rounded-lg bg-gold/5 px-2")} data-testid="insight-row">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          {/* Recordings are kept only of clients' calls (migration 0592); the name stays plain otherwise. */}
          {clientCode ? <button className="block max-w-full truncate text-left font-semibold text-task-text hover:text-gold-secondary" onClick={() => navigate(crmCustomerPath(clientCode))} type="button">{callPartyName(call)}</button>
            : <p className="truncate font-semibold text-task-text">{callPartyName(call)}</p>}
          <p className="truncate text-xs text-task-text-muted">{[formatDateTime(call.started_at ?? call.dialed_at), call.staff, call.offer?.name, call.list?.name].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {row.unsaved ? <Pill tone="warning">Not filled in</Pill> : null}
          {row.differs ? <Pill tone="warning">Differs from sheet</Pill> : null}
        </div>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-task-border p-2">
          <p className="text-xs font-semibold text-task-text-muted">From the recording</p>
          <div className="mt-1 flex flex-wrap gap-1">
            <Pill tone={INTEREST_TONE[interest]}>{insightInterestLabel(interest)}</Pill>
            {ai.outcome === "call_back" ? <Pill tone="muted">Call back</Pill> : ai.outcome === "wrong_number" ? <Pill tone="danger">Wrong number</Pill> : null}
            {ai.visit_intent ? <Pill tone="gold">Visit{ai.visit_when ? `: ${ai.visit_when}` : ""}</Pill> : null}
          </div>
          {ai.summary ? <p className="mt-1 text-sm text-task-text">{ai.summary}</p> : null}
          {ai.evidence.length ? <ul className="mt-1 space-y-0.5 text-xs text-task-text-muted">{ai.evidence.map((line, index) => <li key={index}>“{line}”</li>)}</ul> : null}
        </div>
        <div className="rounded-lg border border-task-border p-2">
          <p className="text-xs font-semibold text-task-text-muted">Caller's sheet</p>
          {row.unsaved ? <p className="mt-1 text-sm text-task-text-muted">Not filled in yet.</p> : (
            <>
              <p className="mt-1 text-sm text-task-text">{[callOutcomeLabel(call.outcome), callInterestLabel(call.interest)].filter(Boolean).join(" · ")}</p>
              {call.notes ? <p className="mt-0.5 line-clamp-3 text-sm text-task-text">{call.notes}</p> : null}
            </>
          )}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {ai.transcript ? (
          <details className="min-w-0 flex-1 text-sm">
            <summary className="cursor-pointer text-xs text-task-text-muted">Transcript{ai.engine === "openai" ? " (OpenAI)" : ""}</summary>
            <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap text-task-text">{ai.transcript}</p>
          </details>
        ) : <span className="flex-1" />}
        {call.recording_status === "uploaded" && !url ? <Button aria-label="Play recording" className="size-11 shrink-0 p-0 sm:size-9" onClick={() => void play()} type="button" variant="ghost"><Mic aria-hidden className="h-4 w-4" /></Button> : null}
      </div>
      {url ? <audio aria-label="Call recording" className="mt-1 w-full" controls preload="none" src={url} /> : null}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
    </li>
  );
}
