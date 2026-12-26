import { useEffect, useState } from "react";
import type { CustomerSourceSummary } from "@jewelos/core";
import { errorMessage } from "@/lib/format";
import { loadCustomerSourcesSummary } from "./api";
import { ErrorPanel, Panel, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";

/** "Sources and evidence" (migration 0548): every source that holds something about the customer. */
export function CustomerSourcesPanel({ clientCode, refresh }: { clientCode: string; refresh: number }) {
  const [items, setItems] = useState<CustomerSourceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    loadCustomerSourcesSummary(clientCode).then((value) => { if (current) { setItems(value); setError(null); } })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, attempt]);
  return (
    <Panel count={items?.length} title="Sources and evidence">
      {error ? <ErrorPanel message={error} onRetry={() => setAttempt((value) => value + 1)} /> : null}
      {!items && !error ? <SkeletonRows rows={3} /> : null}
      {items && items.length === 0 ? <p className="py-2 text-sm text-task-text-muted">No source holds anything about this customer.</p> : null}
      {items?.length ? (
        <>
          <p className="py-1 text-xs text-task-text-muted">Highest-ranked first: when sources disagree, the value of the higher one is shown.</p>
          <ul className="divide-y divide-task-border/70">
            {items.map((item) => {
              const parts = [
                item.rows ? `${item.rows} sheet row${item.rows === 1 ? "" : "s"}` : null,
                item.values ? `${item.values} value${item.values === 1 ? "" : "s"} (${item.shown_values} shown now)` : null,
                item.contacts ? `${item.contacts} contact${item.contacts === 1 ? "" : "s"}` : null,
                item.names ? `${item.names} name${item.names === 1 ? "" : "s"}` : null,
                item.phones ? `${item.phones} number${item.phones === 1 ? "" : "s"}` : null,
                item.identifiers ? `${item.identifiers} ID${item.identifiers === 1 ? "" : "s"}` : null,
              ].filter(Boolean);
              return (
                <li className="py-2 text-sm" key={item.source}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-semibold text-task-text">{item.label}</span>
                    {item.last_row_at ? <span className="text-xs text-task-text-muted">{item.first_row_at && item.first_row_at.slice(0, 10) !== item.last_row_at.slice(0, 10) ? `Read ${formatDate(item.first_row_at)} to ${formatDate(item.last_row_at)}` : `Read ${formatDate(item.last_row_at)}`}</span> : null}
                  </div>
                  <p className="text-xs text-task-text-muted">{parts.join(" · ") || "Nothing counted"}</p>
                  {item.fields_shown.length ? <p className="text-xs text-task-text">Gives the value shown for: {item.fields_shown.join(", ")}</p> : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}
