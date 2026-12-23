import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "@/components/icons";
import {
  customerPageLayout, customerPageMove,
  type CustomerSourceSummary, type CustomerTimelineSort, type CustomerViewPrefs,
} from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerSourcesSummary, loadCustomerViewPrefs, saveCustomerViewPrefs } from "./api";
import { onCrmSessionReset } from "./crmSessionReset";
import { Drawer, ErrorPanel, Panel, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";

/* ---------------------------------------------------------------------------
 * Each person's view of the customer page (migration 0548), read once per
 * session and kept in memory; forgotten on sign-out. A preference of the
 * person, never customer data.
 * ------------------------------------------------------------------------- */
let cached: CustomerViewPrefs | null = null;
let loading: Promise<CustomerViewPrefs> | null = null;
const listeners = new Set<(prefs: CustomerViewPrefs) => void>();
onCrmSessionReset(() => { cached = null; loading = null; });

function publish(prefs: CustomerViewPrefs) {
  cached = prefs;
  for (const listener of listeners) listener(prefs);
}

export function useCustomerViewPrefs(): { prefs: CustomerViewPrefs; loaded: boolean; save: (next: CustomerViewPrefs) => Promise<void> } {
  const [prefs, setPrefs] = useState<CustomerViewPrefs | null>(cached);
  useEffect(() => {
    listeners.add(setPrefs);
    if (!cached) {
      // A view that cannot be read is the default view; the page never waits on it.
      loading ??= loadCustomerViewPrefs().catch(() => ({}));
      void loading.then((value) => { if (!cached) publish(value); });
    }
    return () => { listeners.delete(setPrefs); };
  }, []);
  const save = useCallback(async (next: CustomerViewPrefs) => {
    const saved = await saveCustomerViewPrefs(next);
    publish(saved);
  }, []);
  return { prefs: prefs ?? {}, loaded: prefs !== null, save };
}

/** "Customize view": which sections show, their order, the tab the page opens on and the timeline order. */
export function CustomizeViewDrawer({ prefs, onSave, onClose }: { prefs: CustomerViewPrefs; onSave: (next: CustomerViewPrefs) => Promise<void>; onClose: () => void }) {
  const [order, setOrder] = useState<string[]>(() => customerPageLayout(prefs).map((section) => section.key));
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(prefs.hidden ?? []));
  const [tab, setTab] = useState<"overview" | "activity">(prefs.default_tab ?? "overview");
  const [sort, setSort] = useState<CustomerTimelineSort>(prefs.timeline_sort ?? "latest");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const layout = customerPageLayout({ order, hidden: [...hidden] });
  const save = async (next: CustomerViewPrefs) => {
    setSaving(true); setError(null);
    try { await onSave(next); onClose(); } catch (reason) { setError(errorMessage(reason)); setSaving(false); }
  };
  return (
    <Drawer description="Your own view of every customer's page. Nobody else's view changes, and no customer data changes." onClose={onClose} title="Customize view"
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={saving} onClick={() => void save({})} variant="ghost">Reset to default</Button>
          <Button disabled={saving} onClick={() => void save({ order, hidden: [...hidden], default_tab: tab, timeline_sort: sort })}>{saving ? "Saving…" : "Save view"}</Button>
        </div>
      )}>
      {error ? <div className="mb-2"><ErrorPanel message={error} /></div> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-task-text">Opens on
          <select className="field mt-1 min-h-10" onChange={(event) => setTab(event.target.value as "overview" | "activity")} value={tab}>
            <option value="overview">Overview</option>
            <option value="activity">Activity</option>
          </select>
        </label>
        <label className="block text-sm font-medium text-task-text">Timeline order
          <select className="field mt-1 min-h-10" onChange={(event) => setSort(event.target.value as CustomerTimelineSort)} value={sort}>
            <option value="latest">Latest first</option>
            <option value="earliest">Earliest first</option>
          </select>
        </label>
      </div>
      <h3 className="mb-1 mt-4 text-sm font-semibold text-task-text">Sections</h3>
      <p className="mb-2 text-xs text-task-text-muted">Untick a section to hide it. The order is kept within each column of the Overview.</p>
      <ul className="divide-y divide-task-border/70">
        {layout.map((section, index) => (
          <li className={cn("flex min-h-11 items-center gap-2", !section.shown && "text-task-text-muted")} key={section.key}>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              <input checked={section.shown} onChange={() => setHidden((set) => { const next = new Set(set); if (next.has(section.key)) next.delete(section.key); else next.add(section.key); return next; })} type="checkbox" />
              <span className="truncate">{section.label}</span>
            </label>
            <Button aria-label={`Move ${section.label} up`} className="min-h-9 px-2" disabled={index === 0} onClick={() => setOrder((value) => customerPageMove(value, section.key, -1))} variant="ghost"><ArrowUp aria-hidden className="h-4 w-4" /></Button>
            <Button aria-label={`Move ${section.label} down`} className="min-h-9 px-2" disabled={index === layout.length - 1} onClick={() => setOrder((value) => customerPageMove(value, section.key, 1))} variant="ghost"><ArrowDown aria-hidden className="h-4 w-4" /></Button>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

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
