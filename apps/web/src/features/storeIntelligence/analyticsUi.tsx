import { createContext, useContext, type ReactNode } from "react";
import { formatDuration } from "@jewelos/core";
import { siRateText, type SiAnalytics, type SiChange, type SiFilters, type SiPerson, type SiServerFilters, type SiSessionRow } from "@jewelos/core/salesScore/analytics";
import { fetchSiSessions, type SiCursor } from "@jewelos/data/recordingAnalytics";
import { Button } from "@/components/ui";
import { InfoNote } from "@/components/InfoNote";
import { cn } from "@/lib/utils";
import { Delta } from "./HomeView";
import { siPath } from "./routes";
import { Drawer, ErrorState, OutcomeChip, ScorePill, SkeletonRows, whenText } from "./ui";
import { usePagedQuery } from "./useRevisionQuery";

/** What a figure opens: the chats it was counted from. */
export type Drill = Readonly<{ title: string; metric: string; filters?: SiServerFilters }>;
export type AnalyticsPage = Readonly<{ data: SiAnalytics; filters: SiFilters; multiStore: boolean; drill: (drill: Drill) => void; focus: (patch: Partial<Pick<SiFilters, "branch_ids" | "employee_ids">>) => void; navigate: (path: string) => void }>;
const PageContext = createContext<AnalyticsPage | null>(null);
export const AnalyticsProvider = PageContext.Provider;
export function useAnalytics(): AnalyticsPage {
  const page = useContext(PageContext);
  if (!page) throw new Error("useAnalytics outside Analytics");
  return page;
}

/** The figures at the top of a page. */
export function Kpis({ items }: { items: readonly Readonly<{ label: string; value: ReactNode; change?: SiChange | null; better?: "up" | "down"; sub?: string | undefined; info?: string; drill?: string }>[] }) {
  const { drill } = useAnalytics();
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">{items.map((item) => <div className="ds-card min-w-0 px-4 py-3.5" key={item.label}>
    <div className="flex flex-wrap items-center gap-x-0.5 text-[13px] font-semibold text-task-text-muted">{item.label}{item.info ? <InfoNote label={item.label} text={item.info} /> : null}</div>
    {item.drill ? <button className="mt-1 block text-2xl font-extrabold tabular-nums tracking-[-0.02em] text-task-text underline-offset-4 hover:underline" onClick={() => drill({ title: item.label, metric: item.drill! })} type="button">{item.value}</button> : <p className="mt-1 break-words text-2xl font-extrabold tabular-nums tracking-[-0.02em] text-task-text">{item.value}</p>}
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-task-text-muted">{item.sub}<Delta better={item.better} change={item.change ?? null} /></p>
  </div>)}</div>;
}
export type Column<T> = Readonly<{ label: string; cell: (row: T) => ReactNode; left?: boolean }>;
/** Figures in rows. The first column names the row and, with onRow, opens it. */
export function FigureTable<T>({ rows, columns, rowKey, onRow, label }: { rows: readonly T[]; columns: readonly Column<T>[]; rowKey: (row: T) => string; onRow?: (row: T) => void; label: string }) {
  return <div className="scroll-x relative -mx-4 px-4 sm:-mx-5 sm:px-5"><table aria-label={label} className="w-full whitespace-nowrap text-sm">
    <thead><tr className="text-left text-xs text-task-text-muted">{columns.map((column, index) => <th className={cn("pb-2 pr-4 font-semibold last:pr-0", index && !column.left && "text-right")} key={column.label} scope="col">{column.label}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr className="border-t border-task-border" key={rowKey(row)}>{columns.map((column, index) => index
      ? <td className={cn("py-2.5 pr-4 tabular-nums text-task-text last:pr-0", !column.left && "text-right")} key={column.label}>{column.cell(row)}</td>
      : <th className="py-1 pr-4 text-left font-semibold text-task-text" key={column.label} scope="row">{onRow ? <button className="min-h-11 text-left hover:underline md:min-h-8" onClick={() => onRow(row)} type="button">{column.cell(row)}</button> : <span className="inline-block py-1.5">{column.cell(row)}</span>}</th>)}</tr>)}</tbody>
  </table></div>;
}
/** A share as a bar with its number. */
export function RateBar({ rate, whole, scale = 100, className }: { rate: number | null; whole: number; scale?: number; className?: string }) {
  return <span className={cn("inline-flex w-32 items-center gap-2", className)}><span aria-hidden className="h-2 flex-1 rounded-full bg-tint-slate"><span className="block h-2 rounded-full bg-gold" style={{ width: `${Math.min(100, ((rate ?? 0) / Math.max(scale, 1)) * 100)}%` }} /></span><span className="min-w-9 text-right tabular-nums">{siRateText(rate, whole)}</span></span>;
}
/** Bars on a fixed scale, so close values look close. */
export function ScaleBars({ rows, max, onSelect }: { rows: readonly Readonly<{ key: string; label: string; value: number }>[]; max: number; onSelect: (key: string) => void }) {
  return <ul className="space-y-0.5">{rows.map((row) => <li key={row.key}><button className="grid min-h-11 w-full grid-cols-[minmax(7rem,0.8fr)_minmax(0,1fr)_2.25rem] items-center gap-3 rounded-lg px-1 text-left text-sm font-semibold text-task-text hover:bg-task-muted md:min-h-9" onClick={() => onSelect(row.key)} type="button">{row.label}<span aria-hidden className="h-3 rounded-full bg-tint-slate"><span className="block h-3 rounded-full bg-gold" style={{ width: `${Math.min(100, (row.value / max) * 100)}%` }} /></span><span className="text-right tabular-nums">{row.value.toFixed(1)}</span></button></li>)}</ul>;
}
/** The words customers used are stored in lower case; shown with a capital. */
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A count as a bar beside the largest one. */
export function CountBar({ value, top }: { value: number; top: number }) {
  return <span className="inline-flex w-28 items-center gap-2"><span aria-hidden className="h-2 flex-1 rounded-full bg-tint-slate"><span className="block h-2 rounded-full bg-success" style={{ width: `${(value / Math.max(top, 1)) * 100}%` }} /></span><span className="min-w-6 text-right tabular-nums">{value}</span></span>;
}
export const averageScore = (row: SiPerson, min: number) => (row.scored >= min && row.average_score !== null ? <ScorePill score={row.average_score} /> : <span className="text-task-text-muted">{row.scored ? "Too few" : "—"}</span>);

/** The chats behind a figure, newest first. */
export function DrillDrawer({ request, onClose, navigate }: { request: Drill & Readonly<{ filters: SiServerFilters }>; onClose: () => void; navigate: (path: string) => void }) {
  const page = usePagedQuery<SiSessionRow, SiCursor>(JSON.stringify([request.metric, request.filters]), (cursor, signal) => fetchSiSessions(request.filters, request.metric, cursor ?? undefined, signal), (row) => ({ before: row.created_at, beforeId: row.session_id }));
  return <Drawer onClose={onClose} title={request.title}>
    <p aria-live="polite" className="mb-2 text-sm text-task-text-muted">{page.total === null ? "Counting…" : `${page.total} ${page.total === 1 ? "chat" : "chats"}`}</p>
    {page.error ? <ErrorState message={page.error} onRetry={page.retry} /> : null}
    {!page.rows.length && page.loading ? <SkeletonRows label="Loading chats" rows={4} /> : <ul className="divide-y divide-task-border">{page.rows.map((row) => <li key={row.session_id}><button className="flex min-h-14 w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left enabled:hover:bg-task-muted" disabled={!row.can_open} onClick={() => navigate(siPath.conversation(row.session_id))} title={row.can_open ? undefined : "Only its own store can open it"} type="button">
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-task-text">{row.title ?? row.employee_name}</span><span className="block truncate text-xs text-task-text-muted">{row.title ? `${row.employee_name} · ` : ""}{row.branch_name} · {whenText(row.created_at)}{row.duration_ms ? ` · ${formatDuration(row.duration_ms)}` : ""}</span></span>
      <OutcomeChip outcome={row.outcome} /><ScorePill managerScored={row.manager_scored} score={row.score} /></button></li>)}</ul>}
    {page.hasMore ? <Button className="mt-3 w-full" disabled={page.loading} onClick={page.loadMore} type="button" variant="secondary">{page.loading ? "Loading…" : "Show more"}</Button> : null}
  </Drawer>;
}
