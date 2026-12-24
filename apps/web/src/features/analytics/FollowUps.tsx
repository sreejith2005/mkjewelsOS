import { FOLLOW_UP_COLUMNS, followedUpText, followUpInTime, type FollowUpCounts, type FollowUpLogEntry, type FollowUpRow, type FollowUpSelector } from "@jewelos/core/analytics/followUps";
import { SUPERVISION_ACTION_LABELS } from "@jewelos/core/analytics/supervision";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { EmptyMessage, Panel } from "./components";

const number = (value: number) => value.toLocaleString("en-IN");
const TONES = { good: "text-success", bad: "font-semibold text-task-overdue", warn: "text-warning" } as const;
const PREVIEW = 10;

/**
 * How many times each task was followed up, one row per person (0613): of 10 tasks, 5 followed up 3 or more times, 2 twice,
 * 1 once, 2 never; and of the delayed ones, how many were followed up. Every count opens its tasks.
 */
export function FollowUpTable({ title, info, who, rows, onOpen, onPick }: Readonly<{
  title: string; info: string; who: string; rows: readonly FollowUpRow[];
  onOpen: (row: FollowUpRow, selector: FollowUpSelector | "assigned" | "late" | "overdue", label: string, count: number) => void;
  onPick?: ((row: FollowUpRow) => void) | undefined;
}>) {
  const [all, setAll] = useState(false);
  // Delayed work nobody followed up comes first.
  const sorted = [...rows].sort((a, b) => b.delayed_not_followed_up - a.delayed_not_followed_up || b.none - a.none || a.name.localeCompare(b.name));
  const visible = all ? sorted : sorted.slice(0, PREVIEW);
  return (
    <Panel className="min-w-0" info={info} title={title}>
      {rows.length ? (
        <>
          <div aria-label={title} className="overflow-x-auto rounded-xl border border-task-border" role="region" tabIndex={0}>
            <table className="w-full min-w-[52rem] text-sm tabular-nums">
              <thead className="bg-task-muted text-left text-xs font-semibold text-task-text-muted">
                <tr>
                  <th className="sticky left-0 z-10 bg-task-muted px-2.5 py-2.5" scope="col">{who}</th>
                  <th className="px-2 py-2.5 text-right" scope="col">Total tasks</th>
                  {FOLLOW_UP_COLUMNS.map((column) => <th className={cn("px-2 py-2.5 text-right", column.key === "delayed_followed_up" && "border-l border-task-border")} key={column.key} scope="col">{column.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr className="border-t border-task-border" key={row.id}>
                    <th className="sticky left-0 z-10 max-w-[13rem] bg-task-bg px-2.5 py-1.5 text-left font-medium" scope="row">
                      {onPick ? <button aria-label={`${row.name}: show only this person`} className="min-h-9 max-w-full truncate text-left hover:underline" onClick={() => onPick(row)} type="button">{row.name}</button> : <span className="block truncate py-1.5">{row.name}</span>}
                    </th>
                    <td className="px-1 py-1 text-right"><Count label={`${row.name}: total tasks`} onOpen={() => onOpen(row, "assigned", "All tasks", row.total)} value={row.total} /></td>
                    {FOLLOW_UP_COLUMNS.map((column) => (
                      <td className={cn("px-1 py-1 text-right", column.key === "delayed_followed_up" && "border-l border-task-border")} key={column.key}>
                        <Count label={`${row.name}: ${column.label}`} onOpen={() => onOpen(row, column.selector, column.label, row[column.key])} tone={column.tone} value={row[column.key]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > PREVIEW ? <button className="mt-2 min-h-10 rounded-lg border border-task-border px-3 text-xs font-medium" onClick={() => setAll(!all)} type="button">{all ? `Show first ${PREVIEW}` : `View all ${rows.length}`}</button> : null}
        </>
      ) : <EmptyMessage>No tasks due in this period.</EmptyMessage>}
    </Panel>
  );
}

function Count({ label, onOpen, tone, value }: Readonly<{ label: string; onOpen: () => void; tone?: keyof typeof TONES | undefined; value: number }>) {
  if (!value) return <span className="px-1.5 text-task-text-muted">0</span>;
  return <button aria-label={`${label}, ${value}`} className={cn("min-h-9 min-w-9 rounded-md px-1.5 hover:bg-tint-gold hover:underline", tone && TONES[tone])} onClick={onOpen} type="button">{number(value)}</button>;
}

/** One person's follow-ups as figures. */
export function FollowUpFigures({ counts, onOpen }: Readonly<{ counts: FollowUpCounts; onOpen: (selector: FollowUpSelector, label: string, count: number) => void }>) {
  return (
    <Panel description={`${number(counts.follow_ups)} follow-ups on ${number(counts.total)} tasks`} title="Follow-ups on these tasks">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {FOLLOW_UP_COLUMNS.map((column) => {
          const value = counts[column.key];
          return (
            <button aria-label={`${column.label}: ${value}`} className="rounded-xl border border-task-border px-3 py-2.5 text-left enabled:hover:border-task-accent" disabled={!value} key={column.key} onClick={() => onOpen(column.selector, column.label, value)} type="button">
              <span className={cn("block text-xl font-semibold tabular-nums", !value ? "text-task-text-muted" : column.tone ? TONES[column.tone] : "")}>{number(value)}</span>
              <span className="block text-xs text-task-text-muted">{column.label}</span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

const when = (value: string) => new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Every follow-up of one task: when, by whom, the note, and whether it came before the deadline. */
export function FollowUpLog({ due, log }: Readonly<{ due: string | null; log: readonly FollowUpLogEntry[] | undefined }>) {
  if (!log) return null;
  return (
    <div className="mt-2 rounded-lg bg-task-muted px-3 py-2 text-xs">
      <p className={cn("font-semibold", !log.length && "text-task-text-muted")}>{followedUpText(log.length)}</p>
      {log.length ? (
        <ol aria-label="Follow-ups" className="mt-1 space-y-0.5 text-task-text-muted">
          {log.map((entry, index) => {
            const inTime = followUpInTime(entry, due);
            return (
              <li className="break-words" key={`${entry.at}-${index}`}>
                <span className="font-medium text-task-text">{index + 1}. {when(entry.at)}</span>
                {inTime === null ? null : <span className={inTime ? "text-success" : "text-task-overdue"}> {inTime ? "before" : "after"} the deadline</span>}
                {entry.by ? `, ${entry.by}` : ""}: {entry.remark ?? SUPERVISION_ACTION_LABELS[entry.action] ?? entry.action}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
