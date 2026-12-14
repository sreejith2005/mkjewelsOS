import { useCallback, useEffect, useState } from "react";
import { Lock, PauseCircle, PlayCircle, Save } from "lucide-react";
import { toast } from "sonner";
import {
  loadCustomerSecurityLog, loadCustomerSecurityOverview, pauseCustomerAccess, restoreCustomerAccess, saveCustomerSecurityLimits,
  type CustomerSecurityKind, type CustomerSecurityLogRow, type CustomerSecurityOverview,
} from "@jewelos/data/customers/security";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<CustomerSecurityKind, string> = {
  refused: "Refused", rate_limited: "Limit reached", export_started: "Export", revealed: "Number shown",
};
const FILTERS: readonly (readonly [CustomerSecurityKind | null, string])[] = [
  [null, "All"], ["refused", "Refused"], ["rate_limited", "Limits reached"], ["export_started", "Exports"], ["revealed", "Numbers shown"],
];
const PAGE = 50;

function when(at: string): string {
  return new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** What happened, in words: the function's name is for the log, not for people. */
function detail(row: CustomerSecurityLogRow): string {
  if (row.kind === "revealed") return [row.client_code, row.what === "walkin_register" ? "added as a walk-in" : null].filter(Boolean).join(" · ");
  if (row.kind === "export_started") return row.reason ? `Reason: ${row.reason}` : "";
  return row.message ?? "";
}

/**
 * Settings › Customer data security (migration 0559): the limits on customer searches, pages and
 * numbers shown; the security log; and pausing a person's customer access at once. Shown to
 * people who manage the organization; every action is authorized and audited on the server.
 */
export function CustomerSecurityCard() {
  const [overview, setOverview] = useState<CustomerSecurityOverview | null>(null);
  const [limits, setLimits] = useState({ searches: "", pages: "", reveals: "" });
  const [kind, setKind] = useState<CustomerSecurityKind | null>(null);
  const [rows, setRows] = useState<readonly CustomerSecurityLogRow[]>([]);
  const [more, setMore] = useState(false);
  const [pausing, setPausing] = useState<CustomerSecurityLogRow | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((next: CustomerSecurityOverview) => {
    setOverview(next);
    setLimits({ searches: String(next.limits.searches_per_minute), pages: String(next.limits.profiles_per_hour), reveals: String(next.limits.reveals_per_day) });
  }, []);

  useEffect(() => {
    let live = true;
    loadCustomerSecurityOverview().then((next) => { if (live) apply(next); }).catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [apply]);

  useEffect(() => {
    let live = true;
    loadCustomerSecurityLog(kind, 0, PAGE)
      .then((log) => { if (live) { setRows(log.rows); setMore(log.more); } })
      .catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [kind]);

  const run = async (action: () => Promise<CustomerSecurityOverview>, done: string) => {
    setBusy(true); setError(null);
    try {
      apply(await action());
      toast.success(done);
      const log = await loadCustomerSecurityLog(kind, 0, PAGE);
      setRows(log.rows); setMore(log.more);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const showMore = async () => {
    setBusy(true);
    try {
      const log = await loadCustomerSecurityLog(kind, rows.length, PAGE);
      setRows((current) => [...current, ...log.rows]); setMore(log.more);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const today = overview?.today;
  return (
    <Panel description="Limits on customer searches and numbers, the security log, and pausing someone's customer access. Every change is audited."
      id="settings-customer-security" title="Customer data security">
      <div className="flex flex-col gap-5 text-sm">
        {error ? <p className="rounded-lg border border-task-overdue/40 px-3 py-2 text-task-overdue" role="alert">{error}</p> : null}

        {today ? (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[["Refused today", today.refused], ["Limits reached", today.rate_limited], ["Exports", today.exports], ["Numbers shown", today.revealed]].map(([label, value]) => (
              <div className="rounded-lg border border-task-border px-3 py-2" key={label}>
                <dt className="text-xs text-task-text-muted">{label}</dt><dd className="text-lg font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <section aria-label="Limits per person">
          <h3 className="mb-2 font-semibold">Limits per person</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            {([["searches", "Customer searches a minute"], ["pages", "Customer pages an hour"], ["reveals", "Numbers shown a day"]] as const).map(([key, label]) => (
              <label key={key}>
                <span className="mb-1 block text-xs font-medium text-task-text-muted">{label}</span>
                <input className="task-field" inputMode="numeric" onChange={(event) => setLimits({ ...limits, [key]: event.target.value.replace(/\D/g, "") })} value={limits[key]} />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-task-text-muted">People who may export customers are not limited. Over a limit, the screen asks the person to wait.</p>
          <Button className="mt-3" disabled={busy || !overview}
            onClick={() => void run(() => saveCustomerSecurityLimits({ searches_per_minute: Number(limits.searches), profiles_per_hour: Number(limits.pages), reveals_per_day: Number(limits.reveals) }), "Limits saved.")}>
            <Save />Save limits
          </Button>
        </section>

        {overview?.paused.length ? (
          <section aria-label="Customer access paused">
            <h3 className="mb-2 font-semibold">Customer access paused</h3>
            <ul className="divide-y divide-task-border rounded-lg border border-task-border">
              {overview.paused.map((item) => (
                <li className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between" key={item.user_profile_id}>
                  <span><span className="font-medium">{item.name}</span><span className="block text-xs text-task-text-muted">{item.reason} · {when(item.paused_at)}{item.paused_by ? ` · by ${item.paused_by}` : ""}</span></span>
                  <Button className="min-h-10" disabled={busy} onClick={() => void run(() => restoreCustomerAccess(item.user_profile_id), `${item.name} has customer access again.`)} variant="secondary">
                    <PlayCircle />Restore access
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label="Security log">
          <h3 className="mb-2 font-semibold">Security log</h3>
          <div className="scroll-x no-scrollbar mb-2 flex gap-1.5">
            {FILTERS.map(([value, label]) => (
              <button aria-pressed={kind === value} className={cn("min-h-9 shrink-0 rounded-full border px-3 text-xs font-medium", kind === value ? "border-gold bg-gold/10 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50")}
                key={label} onClick={() => setKind(value)} type="button">{label}</button>
            ))}
          </div>
          {rows.length === 0 ? <p className="text-task-text-muted">Nothing recorded yet.</p> : (
            <ul className="divide-y divide-task-border rounded-lg border border-task-border">
              {rows.map((row, index) => (
                <li className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start sm:justify-between" key={`${row.at}-${index}`}>
                  <span className="min-w-0">
                    <span className="font-medium">{row.name ?? "Unknown person"}</span>
                    <span className="ml-2 rounded-full bg-task-muted px-2 py-0.5 text-xs">{KIND_LABELS[row.kind]}</span>
                    <span className="block break-words text-xs text-task-text-muted">{when(row.at)}{detail(row) ? ` · ${detail(row)}` : ""}</span>
                  </span>
                  {row.user_profile_id && !row.paused && !row.protected ? (
                    <Button className="min-h-9 shrink-0 px-3 text-xs" disabled={busy} onClick={() => { setPausing(row); setReason(""); }} variant="ghost">
                      <PauseCircle />Pause customer access
                    </Button>
                  ) : row.paused ? <span className="text-xs text-task-text-muted"><Lock className="mr-1 inline size-3" />Paused</span> : null}
                </li>
              ))}
            </ul>
          )}
          {more ? <Button className="mt-2" disabled={busy} onClick={() => void showMore()} variant="ghost">Show 50 more</Button> : null}
        </section>

        {pausing ? (
          <form className="rounded-lg border border-gold/50 bg-gold/5 p-3" onSubmit={(event) => {
            event.preventDefault();
            const who = pausing;
            void run(() => pauseCustomerAccess(who.user_profile_id ?? "", reason.trim()), `${who.name ?? "The person"} cannot open CRM until restored.`).then(() => setPausing(null));
          }}>
            <p className="font-semibold">Pause customer access for {pausing.name}</p>
            <p className="mt-1 text-xs text-task-text-muted">They lose CRM and every customer page from their next request, until you restore it here.</p>
            <label className="mt-2 block">
              <span className="mb-1 block text-xs font-medium text-task-text-muted">Why</span>
              <input autoFocus className="task-field" maxLength={300} onChange={(event) => setReason(event.target.value)} value={reason} />
            </label>
            <div className="mt-3 flex gap-2">
              <Button disabled={busy || reason.trim().length < 5} type="submit"><PauseCircle />Pause access</Button>
              <Button onClick={() => setPausing(null)} type="button" variant="ghost">Cancel</Button>
            </div>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}
