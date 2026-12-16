import { useCallback, useEffect, useState } from "react";
import { Archive, RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  crmV2Store, loadCustomerCaptureProblems, retryCustomerCapture,
  type CrmV2StoreReport, type CustomerCaptureProblem,
} from "@jewelos/data/customers/crmIntegration";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { errorMessage } from "@/lib/format";

const COUNT_LABELS: Readonly<Record<string, string>> = {
  clients: "Customers", client_phones: "Numbers", interactions: "Visits and interactions", follow_ups: "Follow-ups",
  appointments: "Appointments", marketing_consents: "Consents", client_remarks: "Remarks",
};

function when(at: string | null | undefined): string {
  return at ? new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
}

/**
 * Settings › CRM V2 data (Super Admin, migration 0560): a dry run of CRM V2's clients with an archive for a fresh
 * start and its restore, and forms whose customer could not be captured, with a retry. Every action is checked and
 * audited on the server. CRM V1 and CRM V2 can no longer be linked (owner 2026-12-16, migration 0566).
 */
export function CrmV2ConnectionCard() {
  const [report, setReport] = useState<CrmV2StoreReport | null>(null);
  const [storeAction, setStoreAction] = useState<"archive" | "restore" | null>(null);
  const [confirm, setConfirm] = useState("");
  const [storeReason, setStoreReason] = useState("");
  const [problems, setProblems] = useState<readonly CustomerCaptureProblem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProblems = useCallback(() => loadCustomerCaptureProblems().then(setProblems), []);
  useEffect(() => {
    let live = true;
    loadCustomerCaptureProblems()
      .then((list) => { if (live) setProblems(list); })
      .catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await action(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const confirmWords = storeAction === "archive" ? "ARCHIVE CRM V2" : "RESTORE CRM V2";
  return (
    <Panel description="A check of CRM V2's own clients, a fresh start for testing, and forms whose customer was not captured. Super Admin only; every change is audited."
      id="settings-crm-v2-connection" title="CRM V2 data">
      <div className="flex flex-col gap-5 text-sm">
        {error ? <p className="rounded-lg border border-task-overdue/40 px-3 py-2 text-task-overdue" role="alert">{error}</p> : null}

        <p className="text-task-text-muted">CRM V1 (the main client database) and CRM V2 keep separate client databases. New walk-ins in CRM V2, and forms and FMS entries with a customer's number, are saved in both. Nothing from CRM V1 goes to CRM V2.</p>

        <section aria-label="CRM V2 store">
          <h3 className="mb-2 font-semibold">CRM V2 store</h3>
          <Button disabled={busy} onClick={() => void run(async () => setReport(await crmV2Store("inventory")))} variant="secondary"><RefreshCw />Check the CRM V2 store</Button>
          {report ? (
            <div className="mt-3 space-y-2">
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.entries(COUNT_LABELS).map(([key, label]) => (
                  <div className="rounded-lg border border-task-border px-3 py-2" key={key}>
                    <dt className="text-xs text-task-text-muted">{label}</dt>
                    <dd className="font-semibold tabular-nums">{report.v2[key] ?? 0}{report.archived[key] ? <span className="ml-1 text-xs font-normal text-task-text-muted">(+{report.archived[key]} archived)</span> : null}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-task-text-muted">
                Waiting visits {report.pending_visits} ({report.pending_visits_older_than_today} from earlier days) · moved from the main database in December {report.moved_from_main_by_0536} ·
                referrals {report.referrals_with_v2_customers} · gift entries {report.gift_entries_with_v2_customers} ·
                by source {Object.entries(report.v2_by_source).map(([source, n]) => `${source} ${n}`).join(", ") || "none"}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => { setStoreAction("archive"); setConfirm(""); setStoreReason(""); }} variant="ghost"><Archive />Archive for a fresh start</Button>
                {Object.values(report.archived).some((n) => n > 0)
                  ? <Button disabled={busy} onClick={() => { setStoreAction("restore"); setConfirm(""); setStoreReason(""); }} variant="ghost"><RotateCcw />Restore the archive</Button> : null}
              </div>
            </div>
          ) : null}
          {storeAction ? (
            <form className="mt-3 rounded-lg border border-gold/50 bg-gold/5 p-3" onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                setReport(await crmV2Store(storeAction, confirm, storeReason.trim()));
                toast.success(storeAction === "archive" ? "CRM V2 is empty. The archive can be restored here." : "The archive is back in CRM V2.");
                setStoreAction(null);
              });
            }}>
              <p className="font-semibold">{storeAction === "archive" ? "Archive every CRM V2 customer" : "Restore the archived CRM V2 customers"}</p>
              <p className="mt-1 text-xs text-task-text-muted">
                {storeAction === "archive"
                  ? "Nothing is deleted: CRM V2 customers, visits and their details move to an archive that no screen shows, and waiting visits are closed. Form submissions, FMS work and the main client database are untouched. Take a database backup first."
                  : "Archived customers return to CRM V2. If a number was captured again since, the restore stops and lists how many."}
              </p>
              <label className="mt-2 block"><span className="mb-1 block text-xs font-medium text-task-text-muted">Why</span>
                <input className="task-field" maxLength={300} onChange={(event) => setStoreReason(event.target.value)} value={storeReason} /></label>
              <label className="mt-2 block"><span className="mb-1 block text-xs font-medium text-task-text-muted">Type {confirmWords}</span>
                <input className="task-field" onChange={(event) => setConfirm(event.target.value)} value={confirm} /></label>
              <div className="mt-3 flex gap-2">
                <Button disabled={busy || confirm !== confirmWords || storeReason.trim().length < 5} type="submit">{storeAction === "archive" ? "Archive" : "Restore"}</Button>
                <Button onClick={() => setStoreAction(null)} type="button" variant="ghost">Cancel</Button>
              </div>
            </form>
          ) : null}
        </section>

        <section aria-label="Forms not captured">
          <h3 className="mb-2 font-semibold">Forms whose customer was not captured</h3>
          {problems.length === 0 ? <p className="text-task-text-muted">None.</p> : (
            <ul className="divide-y divide-task-border rounded-lg border border-task-border">
              {problems.map((item) => (
                <li className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between" key={`${item.crm ?? ""}${item.submission_id}`}>
                  <span><span className="font-medium">{item.form ?? "Form"}</span>
                    <span className="block text-xs text-task-text-muted">{item.crm ? `${item.crm} · ` : ""}{when(item.at)} · {item.result === "skipped" ? "Skipped" : "Failed"}{item.error ? ` · ${item.error}` : ""}</span></span>
                  {item.result === "failed" ? (
                    <Button className="min-h-9" disabled={busy} onClick={() => void run(async () => {
                      const result = await retryCustomerCapture(item.submission_id);
                      toast[result.result === "captured" ? "success" : "error"](result.result === "captured" ? "The customer was captured." : result.error ?? "It failed again.");
                      await loadProblems();
                    })} variant="secondary">Retry</Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Panel>
  );
}
