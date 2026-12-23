import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, Search, UserCog } from "@/components/icons";
import { toast } from "sonner";
import { matchesPersonSearch } from "@jewelos/core";
import { loadQuickDelegationAccess, saveQuickDelegationAccess, type QuickDelegationAccessRow } from "@jewelos/data/tasks/delegation";
import { cn } from "@/lib/utils";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";

/**
 * "Who can use Quick delegation" on the Dashboard and in Permission management ›
 * Quick delegation (permission managers; migration
 * 0518). One switch per active person. The server checks permission
 * management and audits each change; `onSelfChanged` reloads the signed-in
 * person's access so their own Quick delegation appears or disappears at once.
 */
export function QuickDelegationAccess({ defaultOpen = false, onSelfChanged, selfId, tenantId }: Readonly<{ defaultOpen?: boolean; onSelfChanged: () => void; selfId: string; tenantId?: string }>) {
  const [rows, setRows] = useState<QuickDelegationAccessRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (saving !== null) return;
    const controller = new AbortController();
    setError(null);
    loadQuickDelegationAccess(controller.signal)
      .then((result) => { if (!controller.signal.aborted) setRows(result); })
      .catch(() => { if (!controller.signal.aborted) setError("The list of people could not be loaded."); });
    return () => controller.abort();
  }, [generation, saving]);

  const refresh = () => setGeneration((value) => value + 1);
  useTenantRealtimeRefresh({ tenantId, topics: ["settings", "organization"], refresh });

  const enabled = rows?.filter((row) => row.enabled) ?? [];
  const visible = useMemo(() => {
    if (!rows) return [];
    return rows.filter((row) => matchesPersonSearch(query, [row.name, row.code, row.departmentName, row.designation, row.branchName]));
  }, [rows, query]);

  const toggle = async (row: QuickDelegationAccessRow) => {
    setSaving(row.id);
    try {
      await saveQuickDelegationAccess(row.id, !row.enabled);
      setRows((current) => current?.map((item) => item.id === row.id ? { ...item, enabled: !row.enabled } : item) ?? null);
      toast.success(`Quick delegation ${row.enabled ? "turned off" : "turned on"} for ${row.name}.`);
      if (row.id === selfId) onSelfChanged();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The change could not be saved.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <section aria-labelledby="qd-access-heading" className="ds-card shadow-card">
      <button aria-controls="qd-access-list" aria-expanded={open} className="flex w-full flex-wrap items-center gap-3 px-4 py-3.5 text-left sm:px-5" onClick={() => setOpen((value) => !value)} type="button">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tint-gold text-tint-gold-ink"><UserCog aria-hidden className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold" id="qd-access-heading">Who can use Quick delegation</span>
          <span className="block truncate text-sm text-task-text-muted">
            {rows === null ? (error ?? "Loading…") : enabled.length ? `${enabled.length} ${enabled.length === 1 ? "person has" : "people have"} it: ${enabled.map((row) => row.name).join(", ")}` : "Nobody has it yet. Open to choose people."}
          </span>
        </span>
        <span className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-task-border px-3 text-sm font-semibold">{open ? "Close" : "Choose people"}<ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} /></span>
      </button>
      {open ? (
        <div className="border-t border-task-border px-4 pb-4 pt-3 sm:px-5" id="qd-access-list">
          {error ? (
            <p className="text-sm text-task-overdue" role="alert">{error} <button className="font-semibold text-gold-secondary" onClick={refresh} type="button">Try again</button></p>
          ) : rows === null ? (
            <p className="flex items-center gap-2 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading people…</p>
          ) : (
            <>
              <label className="relative block sm:max-w-sm">
                <span className="sr-only">Search people</span>
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
                <input className="task-field min-h-10 w-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Search name, code, department" type="search" value={query} />
              </label>
              <ul aria-label="People and their Quick delegation access" className="mt-3 max-h-[26rem] divide-y divide-task-border overflow-y-auto rounded-xl border border-task-border">
                {visible.map((row) => (
                  <li className="flex items-center gap-3 px-3 py-2.5" key={row.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{row.name}{row.id === selfId ? " (you)" : ""}</span>
                      <span className="block truncate text-xs text-task-text-muted">{[row.designation, row.departmentName, row.branchName].filter(Boolean).join(" · ") || row.role.replaceAll("_", " ")}</span>
                    </span>
                    <button
                      aria-checked={row.enabled}
                      aria-label={`Quick delegation for ${row.name}`}
                      className={cn("relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50", row.enabled ? "bg-gold" : "bg-task-border")}
                      disabled={saving !== null}
                      onClick={() => void toggle(row)}
                      role="switch"
                      type="button"
                    >
                      {saving === row.id ? <Loader2 aria-hidden className="absolute left-1/2 top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 animate-spin text-task-text" /> : <span className={cn("absolute top-1 size-5 rounded-full bg-task-bg shadow-sm transition-all", row.enabled ? "left-6" : "left-1")} />}
                    </button>
                  </li>
                ))}
                {!visible.length ? <li className="px-3 py-6 text-center text-sm text-task-text-muted">Nobody matches.</li> : null}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
