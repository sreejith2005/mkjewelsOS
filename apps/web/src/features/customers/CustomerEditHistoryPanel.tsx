import { useEffect, useState } from "react";
import { History, Undo2 } from "@/components/icons";
import type { CustomerEditHistory } from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { loadCustomerEditHistory, revertCustomerEdit } from "./api";
import { ErrorPanel, Panel } from "./crmUi";
import { formatDateTime } from "./format";

/** Every correction made on the page: before, after, who, when, why; undo the ones still in force. */
export function CustomerEditHistoryPanel({ clientCode, refresh, onChanged }: { clientCode: string; refresh: number; onChanged: () => void }) {
  const [history, setHistory] = useState<CustomerEditHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    loadCustomerEditHistory(clientCode).then((value) => { if (current) setHistory(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, attempt]);
  if (error && !history) return <Panel title="Edit history"><ErrorPanel message={error} onRetry={() => { setError(null); setAttempt((value) => value + 1); }} /></Panel>;
  if (!history || history.items.length === 0) return null;
  const undo = async (id: string) => {
    if (busy) return;
    setBusy(id); setError(null);
    try { await revertCustomerEdit(id, history.version); onChanged(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  return (
    <Panel count={history.items.length} title={<span className="inline-flex items-center gap-1.5"><History aria-hidden className="h-4 w-4" />Edit history</span>}>
      {error ? <div className="py-2"><ErrorPanel message={error} /></div> : null}
      <ul className="divide-y divide-task-border/70">
        {history.items.map((item) => (
          <li className="py-2 text-sm" key={item.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold text-task-text">{item.label}</span>
              <span className="text-xs text-task-text-muted">{item.by ?? "Someone"} · {formatDateTime(item.at)}</span>
            </div>
            <p className="break-words text-task-text">
              {item.kind === "removed" ? <>Removed <span className="font-medium">{item.from}</span></>
                : item.kind === "final" ? <>Confirmed as final: <span className="font-medium">{item.to ?? "nothing recorded"}</span></>
                : item.field === "name_family" ? <><span className="font-medium">{item.from}</span> became a family member, {item.to}</>
                : <><span className="text-task-text-muted">{item.from ?? "—"}</span> → <span className="font-medium">{item.cleared ? "Cleared" : item.to ?? "—"}</span></>}
            </p>
            {item.reason ? <p className="text-xs text-task-text-muted">Why: {item.reason}</p> : null}
            {item.reverted_at ? <p className="text-xs text-task-text-muted">Undone by {item.reverted_by ?? "someone"} on {formatDateTime(item.reverted_at)}</p> : null}
            {item.can_undo ? (
              <Button className="mt-1 min-h-8 px-2 text-xs" disabled={busy !== null} onClick={() => void undo(item.id)} variant="ghost">
                <Undo2 aria-hidden className="h-3.5 w-3.5" />{busy === item.id ? "Undoing…" : item.kind === "classification" ? "Let the billing data decide again" : item.kind === "removed" ? "Bring back" : item.kind === "final" ? "Take back the confirmation" : "Use the sheet value again"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
