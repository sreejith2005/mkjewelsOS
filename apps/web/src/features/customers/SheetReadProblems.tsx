import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "@/components/icons";
import { describeSheetSyncError, SHEET_STALE_AFTER_MS, type CustomerListFilterOptions } from "@jewelos/core";
import { formatDateTime } from "@/features/customers/format";
import { Disclosure, Drawer } from "./crmUi";

type ImportItem = CustomerListFilterOptions["import"][number];

/** The sheets that failed, the scheduled ones not read for over 2 hours, and a one-line summary. */
export function dataHealthOf(items: readonly ImportItem[], now: number = Date.now()) {
  const failed = items.filter((item) => item.failed);
  const stale = items.filter((item) => !item.failed && item.scheduled && item.last_run_at && now - Date.parse(item.last_run_at) > SHEET_STALE_AFTER_MS);
  const attention = failed.length + stale.length;
  const latest = (values: (string | null | undefined)[]) => values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const lastRead = latest(items.map((item) => item.last_run_at));
  const lastOk = latest(items.map((item) => item.last_ok_at));
  // Without any read on record the status is unknown, never "up to date".
  const known = items.length > 0 && lastRead !== null;
  const summary = attention ? `${attention} sheet${attention === 1 ? " needs" : "s need"} attention`
    : known ? "Sheets up to date" : "Sheet status not available";
  return { failed, stale, attention, lastRead, lastOk, known, total: items.length, summary };
}

/**
 * Data health (owner brief 2026-12-04): a small status by the page title.
 * When a sheet failed or has not been read for a while, it opens a panel
 * naming each sheet, what went wrong, what to do and when; the short code
 * sits under "Technical details". The list keeps showing what was read before.
 */
export function DataHealth({ items, now = Date.now() }: Readonly<{ items: readonly ImportItem[]; now?: number }>) {
  const [open, setOpen] = useState(false);
  const health = dataHealthOf(items, now);
  if (!health.attention) {
    if (!health.known) return null;
    return (
      <span className="inline-flex items-center gap-1 text-xs text-task-text-muted" title={health.lastRead ? `Last read ${formatDateTime(health.lastRead)}` : undefined}>
        <CheckCircle2 aria-hidden className="h-3.5 w-3.5 text-success" />{health.summary}
      </span>
    );
  }
  return (
    <>
      <button aria-haspopup="dialog" className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-warning/45 bg-warning/10 px-2 text-xs font-semibold text-task-text hover:border-warning focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setOpen(true)} type="button">
        <AlertTriangle aria-hidden className="h-3.5 w-3.5 text-gold" />{health.summary}
      </button>
      {open ? (
        <Drawer description="The CRM keeps showing what was read before." onClose={() => setOpen(false)} title="Data health">
          <ul className="space-y-3">
            {health.failed.map((item) => {
              const { problem, fix } = describeSheetSyncError(item.error);
              return (
                <li className="rounded-lg border border-task-border p-3 text-sm" key={item.source}>
                  <p className="font-semibold text-task-text">{item.label ?? item.source}</p>
                  <p className="mt-0.5 text-task-text">{problem}</p>
                  <p className="mt-1 text-task-text-muted"><span className="font-medium text-task-text">What to do: </span>{fix}</p>
                  <p className="mt-1 text-xs text-task-text-muted">
                    {item.error_since ? `Failing since ${formatDateTime(item.error_since)}. ` : ""}
                    {item.last_ok_at ? `Last good read ${formatDateTime(item.last_ok_at)}. ` : "No good read recorded yet. "}
                    {item.last_run_at ? `Last try ${formatDateTime(item.last_run_at)}.` : ""}
                  </p>
                  <Disclosure className="mt-1" title="Technical details">
                    <p className="pb-1 text-xs text-task-text-muted">Code: <code>{item.error ?? "unknown"}</code> ({item.source})</p>
                  </Disclosure>
                </li>
              );
            })}
            {health.stale.map((item) => (
              <li className="rounded-lg border border-task-border p-3 text-sm" key={item.source}>
                <p className="font-semibold text-task-text">{item.label ?? item.source}</p>
                <p className="mt-0.5 text-task-text">Not read since {formatDateTime(item.last_run_at!)}, with no error recorded.</p>
                <p className="mt-1 text-task-text-muted"><span className="font-medium text-task-text">What to do: </span>The 5-minute sheet sync may have stopped. Tell the developer; it is usually the scheduled job or its secret.</p>
                <Disclosure className="mt-1" title="Technical details">
                  <p className="pb-1 text-xs text-task-text-muted">Code: <code>not_read_recently</code> ({item.source})</p>
                </Disclosure>
              </li>
            ))}
          </ul>
        </Drawer>
      ) : null}
    </>
  );
}
