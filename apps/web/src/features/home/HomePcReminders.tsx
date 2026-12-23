import { useEffect, useState } from "react";
import { BellRinging, ChevronRight } from "@/components/icons";
import { Chip } from "@/components/kit";
import { Button } from "@/components/ui";
import { loadMyPcReminders, type PcReminder } from "@jewelos/data/notifications/pcReminders";
import { BROWSER_ALERT_TEXT, useBrowserAlerts } from "@/features/notifications/BrowserAlertsCard";
import { dueLabel } from "./HomeWorkCards";

const SHOWN = 3;

/**
 * Reminders a Process Coordinator sent me, first on Home. The server lists only work that is still open and mine,
 * so a reminder leaves by itself when the work is done. Nothing shows when there is none, or when the read fails:
 * the same reminder is also in Notifications.
 */
export function HomePcReminders({ onNavigate, profileId, refreshSignal, timezone }: Readonly<{ onNavigate: (path: string) => void; profileId: string; refreshSignal: number; timezone: string }>) {
  const [rows, setRows] = useState<readonly PcReminder[]>([]);
  const [all, setAll] = useState(false);
  const alerts = useBrowserAlerts(rows.length ? profileId : undefined);
  useEffect(() => {
    const controller = new AbortController();
    loadMyPcReminders(controller.signal).then((next) => { if (!controller.signal.aborted) setRows(next); }).catch(() => undefined);
    return () => controller.abort();
  }, [profileId, refreshSignal]);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <section aria-labelledby="home-pc-reminders-heading" className="ds-card p-4 ring-2 ring-inset ring-gold sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-extrabold leading-6 tracking-[-0.02em]" id="home-pc-reminders-heading"><BellRinging aria-hidden className="size-5 shrink-0 text-gold-secondary" />{rows.length === 1 ? "Reminder" : `${rows.length} reminders`} from your Process Coordinator</h2>
      <ul className="mt-2 divide-y divide-task-border/70">
        {shown.map((row) => {
          const overdue = row.dueAt !== null && Date.parse(row.dueAt) < Date.now();
          return (
            <li key={row.id}>
              <a className="-mx-2 flex min-h-[3.75rem] items-center gap-3 rounded-xl px-2 py-2 hover:bg-task-muted" href={row.link} onClick={(event) => { event.preventDefault(); onNavigate(row.link); }}>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words text-[15px] font-semibold leading-[1.3125rem]">{row.title}</span>
                  <span className="block text-[13px] text-task-text-muted">{[row.dueAt ? `${overdue ? "Was due" : "Due"} ${dueLabel(row.dueAt, timezone)}` : null, row.fromName ? `Reminder from ${row.fromName}` : null].filter(Boolean).join(" · ")}</span>
                  {row.remark ? <span className="mt-0.5 block break-words text-sm">{row.remark}</span> : null}
                </span>
                {overdue ? <Chip tone="rose">Overdue</Chip> : null}
                <ChevronRight aria-hidden className="shrink-0 text-task-text-muted" size={16} />
              </a>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN ? <button className="min-h-11 rounded-xl text-sm font-semibold text-gold-secondary" onClick={() => setAll((value) => !value)} type="button">{all ? "Show fewer" : `Show all ${rows.length}`}</button> : null}
      {alerts.state === "off" ? <div className="mt-2"><Button disabled={alerts.busy} onClick={() => void alerts.turnOn()} type="button" variant="secondary">{alerts.busy ? "Switching on…" : "Turn on phone alerts"}</Button></div> : null}
      {alerts.state === "install" ? <p className="mt-2 text-sm text-task-text-muted">{BROWSER_ALERT_TEXT.install}</p> : null}
      {alerts.error ? <p className="mt-1 text-sm text-danger" role="alert">{alerts.error}</p> : null}
    </section>
  );
}
