import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { EyeOff, Lock, MoreHorizontal, Search } from "@/components/icons";
import { type CustomerListFilterOptions } from "@jewelos/core";
import {
  customerJoinedText, customerKeepOutExplain, customerRuleParts, customerSavedChangeText, customerSavedExplain,
  type CustomerRequest, type CustomerSavedFilter, type CustomerSavedFilters, type CustomerSavedPage, type CustomerSavedPreview,
} from "@jewelos/core/customerSavedFilters";
import { ActionMenu } from "@/components/ActionMenu";
import { Button, Modal } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  acceptCustomerSavedPlaces, chooseCustomerSavedFilter, loadCustomerKeptOutTags, loadCustomerSavedCounts, loadCustomerSavedFilters, loadCustomerSavedPage, previewCustomerSavedFilter, revertCustomerSavedFilter, saveCustomerSavedFilter,
} from "./api";
import { customerValueLabel } from "./customerValueLabels";
import { Drawer, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";
import { forgetKeptOutTags } from "./KeptOutTag";

const n = (value: number) => value.toLocaleString("en-IN");
const LINK = "min-h-9 rounded-md px-1 text-[13px] font-semibold text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50";
const ACTION = "min-h-10 rounded-full border border-task-border px-3 text-[13px] font-semibold hover:border-gold/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold";

export type SavedDialog = Readonly<{
  /** The search to keep, or null to change only its name and who has it. */
  request: CustomerRequest | null;
  /** The saved filter this changes; null for a new one. */
  filter: CustomerSavedFilter | null;
  start?: Readonly<{ name?: string; shared?: boolean; keepOut?: boolean }>;
}>;

/** "Save this filter", and every change of a saved one: what will happen is said before it is saved. */
export function SaveFilterDialog({ dialog, canManage, ticks, onClose, onSaved }: { dialog: SavedDialog; canManage: boolean; ticks: boolean; onClose: () => void; onSaved: (filter: CustomerSavedFilter) => void }) {
  const { filter, start } = dialog;
  const request = dialog.request ?? filter?.rule ?? {};
  const [name, setName] = useState(start?.name ?? filter?.name ?? "");
  const [shared, setShared] = useState(start?.shared ?? filter?.shared ?? false);
  const [keepOut, setKeepOut] = useState((start?.keepOut ?? filter?.keep_out ?? false) && (start?.shared ?? filter?.shared ?? start?.keepOut ?? false));
  const [keepBuyers, setKeepBuyers] = useState(filter?.keep_buyers ?? false);
  const [preview, setPreview] = useState<CustomerSavedPreview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify(request);
  useEffect(() => {
    let current = true;
    setPreview(null); setFailed(null);
    previewCustomerSavedFilter(request, filter?.id ?? null).then((value) => { if (current) setPreview(value); }).catch((reason: unknown) => { if (current) setFailed(errorMessage(reason)); });
    return () => { current = false; };
    // The request's content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, filter?.id, attempt]);
  const save = async () => {
    if (saving || !name.trim()) return;
    setSaving(true); setError(null);
    try {
      const saved = await saveCustomerSavedFilter({
        ...(filter ? { id: filter.id, version: filter.version } : {}), name: name.trim(), ...(dialog.request ? { request: dialog.request } : {}), shared, keep_out: shared && keepOut, keep_buyers: shared && keepOut && keepBuyers,
        ...(preview?.clients !== undefined ? { expect: preview.clients } : {}),
      });
      forgetKeptOutTags();
      onSaved(saved);
    } catch (reason: unknown) { setError(errorMessage(reason)); setSaving(false); }
  };
  const problem = preview?.problem;
  return (
    <Modal onClose={onClose} title={filter ? dialog.request ? `Update ${filter.name}` : filter.name : "Save this filter"}>
      <form className="grid gap-4 text-sm text-task-text" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="block">
          <span className="mb-1 block font-semibold">Name</span>
          <input className="field" data-autofocus maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="For example: Doctors in Pune" value={name} />
        </label>
        <p aria-live="polite">
          {failed ? <span role="alert">Could not count the clients. {failed} <button className={LINK} onClick={() => setAttempt((value) => value + 1)} type="button">Retry</button></span>
            : problem ? <span className="text-danger" role="alert">{problem}</span> : preview ? customerSavedExplain(preview) : <span className="text-task-text-muted">Counting the clients…</span>}
        </p>
        {ticks ? <p className="text-task-text-muted">Your ticks are not saved.</p> : null}
        <fieldset>
          <legend className="mb-1 font-semibold">Who can use it?</legend>
          <label className="flex min-h-11 items-center gap-2"><input checked={!shared} className="h-5 w-5" onChange={() => { setShared(false); setKeepOut(false); }} type="radio" />Only me</label>
          <label className={cn("flex min-h-11 items-center gap-2", !canManage && "opacity-60")}><input checked={shared} className="h-5 w-5" disabled={!canManage} onChange={() => setShared(true)} type="radio" />
            <span>Everyone{canManage ? null : <span className="block text-[13px] text-task-text-muted">Needs the permission "Manage shared client filters".</span>}</span></label>
        </fieldset>
        {shared ? (
          <div className="rounded-xl border border-task-border p-3">
            <label className="flex min-h-11 items-center gap-2 font-semibold"><input checked={keepOut} className="h-5 w-5" onChange={(event) => setKeepOut(event.target.checked)} type="checkbox" />Keep them out of All clients</label>
            {keepOut && preview && !problem ? (
              <>
                <p className="mt-1" data-testid="keep-out-effect">{customerKeepOutExplain(preview, keepBuyers)} They are still found by phone number, in walk-ins, calls, forms and everywhere else.</p>
                {preview.bought > 0 ? (
                  <fieldset className="mt-3">
                    <legend className="font-medium">{n(preview.bought)} of them {preview.bought === 1 ? "has" : "have"} bought from us. Keep those in All clients too?</legend>
                    <div className="flex gap-6">
                      <label className="flex min-h-11 items-center gap-2"><input checked={!keepBuyers} className="h-5 w-5" onChange={() => setKeepBuyers(false)} type="radio" />No</label>
                      <label className="flex min-h-11 items-center gap-2"><input checked={keepBuyers} className="h-5 w-5" onChange={() => setKeepBuyers(true)} type="radio" />Yes</label>
                    </div>
                  </fieldset>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="text-danger" role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} type="button" variant="secondary">Cancel</Button>
          <Button disabled={saving || !name.trim() || Boolean(problem)} type="submit">{saving ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}

type MenuProps = Readonly<{
  chosen: readonly string[]; left: readonly string[]; franchise: string;
  onUse: (ids: readonly string[], close: boolean) => void; onLeaveOut: (id: string) => void; onChange: (filter: CustomerSavedFilter) => void; onDialog: (dialog: SavedDialog) => void; onDetails: (filter: CustomerSavedFilter) => void;
  onDeleted: (id: string) => void; onReloaded: () => void; onClose: () => void; fieldLabel: (key: string) => string;
}>;

/** The "Saved filters" list: under its button on a computer, a full sheet on a phone. */
export function SavedFiltersMenu({ wide, ...props }: MenuProps & Readonly<{ wide: boolean }>) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    if (!wide) return;
    const onDown = (event: MouseEvent) => {
      const at = event.target as HTMLElement;
      // The button that opened it closes it by itself; a dialog on top is not "outside".
      if (!root.current?.contains(at) && !at.closest?.("[data-saved-filters-button], [role=dialog]")) close.current();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector("[role=dialog]")) { event.preventDefault(); close.current(); } };
    document.addEventListener("mousedown", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [wide]);
  // The button moves with the width of the window, to either end of the bar: the panel stays inside the window wherever it is.
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!wide) return;
    const put = () => {
      const at = root.current?.parentElement?.getBoundingClientRect();
      if (!at) return;
      const view = document.documentElement.clientWidth, width = Math.min(416, view - 24);
      setPlace({ width, left: Math.max(12, Math.min(at.right - width, view - width - 12)) - at.left, maxHeight: Math.max(240, window.innerHeight - at.bottom - 24) });
    };
    put();
    window.addEventListener("resize", put);
    return () => window.removeEventListener("resize", put);
  }, [wide]);
  if (!wide) return <Modal mobileFullscreen onClose={props.onClose} title="Saved filters"><MenuBody {...props} /></Modal>;
  return <div aria-label="Saved filters" className="absolute top-full z-40 mt-2 overflow-y-auto overscroll-contain rounded-2xl border border-task-border bg-task-bg p-4 shadow-lift" ref={root} role="region" style={place}><MenuBody {...props} /></div>;
}

function MenuBody({ chosen, left, franchise, onUse, onLeaveOut, onChange, onDialog, onDetails, onDeleted, onReloaded, onClose, fieldLabel }: MenuProps) {
  const [saved, setSaved] = useState<CustomerSavedFilters | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [counts, setCounts] = useState<Readonly<Record<string, number | null>>>({});
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState<Readonly<{ text: string; undo?: () => Promise<unknown> }> | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(null);
    void (async () => {
      let value: CustomerSavedFilters;
      try { value = await loadCustomerSavedFilters(); } catch (reason: unknown) { if (current) setFailed(errorMessage(reason)); return; }
      if (!current) return;
      setSaved(value);
      // The names first; the counts follow, a few at a time.
      const ids = value.filters.filter((filter) => !filter.locked && !filter.problem).map((filter) => filter.id);
      for (let at = 0; at < ids.length && current; at += 3) {
        try { const some = await loadCustomerSavedCounts(ids.slice(at, at + 3), franchise); if (current) setCounts((now) => ({ ...now, ...some })); } catch { /* a missing count is shown as a dash */ }
      }
    })();
    return () => { current = false; };
  }, [franchise, round]);
  const changed = () => { setRound((value) => value + 1); onReloaded(); forgetKeptOutTags(); };
  const act = async (work: () => Promise<unknown>, text: string, undo?: () => Promise<unknown>, after?: () => void) => {
    try { await work(); after?.(); setOpen(null); setStatus({ text, ...(undo ? { undo } : {}) }); changed(); } catch (reason: unknown) { setStatus({ text: errorMessage(reason) }); }
  };
  if (failed) return <p className="text-sm text-task-text" role="alert">{/could not find the function|schema cache/i.test(failed) ? "The database is waiting for an update. Ask the person who runs JewelOS updates to apply it." : failed} <button className={LINK} onClick={() => setRound((value) => value + 1)} type="button">Retry</button></p>;
  if (!saved) return <SkeletonRows label="Loading the saved filters" rows={3} />;
  const matching = saved.filters.filter((filter) => filter.name.toLowerCase().includes(query.trim().toLowerCase()));
  const groups: readonly [string, readonly CustomerSavedFilter[]][] = [["For everyone", matching.filter((filter) => filter.shared)], ["Only mine", matching.filter((filter) => !filter.shared)]];
  const toggle = (id: string) => onUse(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id], false);
  const row = (filter: CustomerSavedFilter) => {
    const count = counts[filter.id];
    const usable = !filter.locked && !filter.problem;
    const expanded = open === filter.id;
    return (
      <li key={filter.id}>
        <div className="flex items-center gap-1">
          <input aria-label={`Tick ${filter.name}`} checked={chosen.includes(filter.id)} className="mx-1 h-5 w-5 shrink-0" disabled={!usable} onChange={() => toggle(filter.id)} type="checkbox" />
          <button className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-60" disabled={!usable} onClick={() => onUse([filter.id], true)} type="button">
            <span className="min-w-0 flex-1 break-words font-semibold">{filter.name}{left.includes(filter.id) ? <span className="ml-1 font-normal text-task-text-muted">(left out)</span> : null}</span>
            {filter.locked ? <Lock aria-label="Uses a field you may not see" className="h-4 w-4 shrink-0" /> : null}
            {filter.keep_out ? <EyeOff aria-label="Kept out of All clients" className="h-4 w-4 shrink-0" /> : null}
            {filter.locked ? null : <span className="shrink-0 tabular-nums text-task-text-muted">{filter.problem ? "Off" : count === undefined ? "…" : count === null ? "–" : n(count)}</span>}
          </button>
          {filter.locked ? null : <button aria-expanded={expanded} aria-label={`More for ${filter.name}`} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setOpen(expanded ? null : filter.id)} type="button"><MoreHorizontal aria-hidden className="h-5 w-5" /></button>}
        </div>
        {filter.problem ? <p className="pb-1 pl-8 text-[13px] text-danger">Switched off: {filter.problem}</p> : null}
        {filter.counting ? <p className="pb-1 pl-8 text-[13px] text-task-text-muted">Counting its clients: {n(filter.counting.done)} of {n(filter.counting.total ?? 0)}{filter.counting.first ? "" : ". Until then All clients stays as it was"}.</p> : null}
        {filter.fresh ? <p className="pb-1 pl-8 text-[13px]"><button className={LINK} onClick={() => onDetails(filter)} type="button">{n(filter.fresh)} joined through something new</button></p> : null}
        {expanded ? (
          <div className="pb-3 pl-8">
            <p className="mb-2 break-words text-[13px] text-task-text-muted">{customerRuleParts(filter.rule ?? {}, fieldLabel, customerValueLabel).join(" · ")}</p>
            <div className="flex flex-wrap gap-2">
              {filter.can_change ? <button className={ACTION} onClick={() => onDialog({ request: null, filter })} type="button">Rename</button> : null}
              {filter.can_change ? <button className={ACTION} onClick={() => onChange(filter)} type="button">Change</button> : null}
              {usable ? <button className={ACTION} onClick={() => onLeaveOut(filter.id)} type="button">Leave out</button> : null}
              <button className={ACTION} onClick={() => onDialog({ request: filter.rule ?? {}, filter: null, start: { name: `${filter.name} copy`.slice(0, 60) } })} type="button">Make a copy</button>
              {saved.can_manage && filter.can_change ? <button className={ACTION} onClick={() => onDialog({ request: null, filter, start: { shared: !filter.shared } })} type="button">{filter.shared ? "Stop sharing" : "Share"}</button> : null}
              {saved.can_manage && filter.can_change ? <button className={ACTION} onClick={() => onDialog({ request: null, filter, start: { shared: true, keepOut: !filter.keep_out } })} type="button">{filter.keep_out ? "Put back in All clients" : "Keep out of All clients"}</button> : null}
              <button className={ACTION} onClick={() => onDetails(filter)} type="button">Details</button>
              {filter.can_change ? <button className={cn(ACTION, "text-danger")} onClick={() => void act(() => revertCustomerSavedFilter(filter.id, filter.version), `${filter.name} is deleted. No client was deleted.`, () => revertCustomerSavedFilter(filter.id, filter.version + 1, filter.version), () => onDeleted(filter.id))} type="button">Delete</button> : null}
            </div>
          </div>
        ) : null}
      </li>
    );
  };
  return (
    <div className="text-sm text-task-text">
      {saved.filters.length ? (
        <label className="relative mb-2 block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input aria-label="Find a saved filter" className="field min-h-10 pl-9" data-autofocus onChange={(event) => setQuery(event.target.value)} placeholder="Find a saved filter" type="search" value={query} /></label>
      ) : <p className="py-2">Search or filter, then press Save this filter.</p>}
      {status ? <p aria-live="polite" className="mb-2 rounded-lg bg-tint-slate px-3 py-2 text-tint-slate-ink">{status.text} {status.undo ? <button className="min-h-9 font-semibold underline underline-offset-2" onClick={() => void act(status.undo!, "It is back.")} type="button">Undo</button> : null}</p> : null}
      {groups.map(([title, filters]) => filters.length ? <section aria-label={title} className="mb-2" key={title}><h3 className="text-[13px] font-semibold text-task-text-muted">{title}</h3><ul>{filters.map(row)}</ul></section> : null)}
      {saved.filters.length && !matching.length ? <p className="py-2 text-task-text-muted">No saved filter has that name.</p> : null}
      {matching.some((filter) => filter.keep_out) ? <p className="mt-1 flex items-center gap-2 text-[13px] text-task-text-muted"><EyeOff aria-hidden className="h-4 w-4 shrink-0" />Kept out of All clients until you choose it.</p> : null}
      {saved.deleted.length ? (
        <details className="mt-2"><summary className="min-h-9 cursor-pointer text-[13px] font-semibold text-task-text-muted">Deleted in the last 30 days ({saved.deleted.length})</summary>
          <ul>{saved.deleted.map((item) => <li className="flex min-h-11 items-center gap-2" key={item.id}><span className="min-w-0 flex-1 break-words">{item.name}</span><button className={LINK} onClick={() => void act(() => revertCustomerSavedFilter(item.id, item.version, item.version - 1), `${item.name} is back.`)} type="button">Put back</button></li>)}</ul></details>
      ) : null}
      {chosen.length ? <div className="sticky bottom-0 -mx-4 -mb-4 mt-2 flex justify-end gap-2 border-t border-task-border bg-task-bg px-4 py-3"><Button onClick={() => onUse([], true)} variant="ghost">Use none</Button><Button onClick={onClose}>Done</Button></div> : null}
    </div>
  );
}

/** One saved filter: what it asks, who joined through something new, what was decided by hand, and every change. */
export function SavedFilterDetails({ filter, fieldLabel, options, onClose, onChanged, onOpenClient }: { filter: CustomerSavedFilter; fieldLabel: (key: string) => string; options: CustomerListFilterOptions | null; onClose: () => void; onChanged: () => void; onOpenClient: (code: string) => void }) {
  const [page, setPage] = useState<CustomerSavedPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    loadCustomerSavedPage(filter.id).then((value) => { if (current) { setPage(value); setError(null); } }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [filter.id, round]);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); forgetKeptOutTags(); setRound((value) => value + 1); onChanged(); } catch (reason: unknown) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const words = (rule: CustomerRequest) => customerRuleParts(rule, fieldLabel, customerValueLabel, (id) => options?.franchises?.find((item) => item.id === id)?.name ?? null).join(" · ");
  const part = (title: string, children: ReactNode) => <section className="border-t border-task-border py-4"><h3 className="mb-2 text-base font-extrabold tracking-[-0.02em]">{title}</h3>{children}</section>;
  return (
    <Drawer onClose={onClose} title={filter.name} width="lg">
      <div className="text-sm text-task-text">
        {error ? <p className="mb-3 text-danger" role="alert">{error} <button className={LINK} onClick={() => setRound((value) => value + 1)} type="button">Retry</button></p> : null}
        {!page ? error ? null : <SkeletonRows label="Loading the saved filter" rows={4} /> : (
          <>
            <p className="break-words pb-4">{words(page.rule ?? {})}</p>
            {page.problem ? <p className="mb-4 rounded-lg bg-tint-rose px-3 py-2 text-tint-rose-ink">Switched off: {page.problem}{page.keep_out ? " Its clients are back in All clients." : ""}</p> : null}
            {page.joined.length ? part("Joined through something new", <>
              <ul className="space-y-1">{page.joined.map((item, index) => <li key={index}>{customerJoinedText(item)}</li>)}</ul>
              {page.can_change ? <Button className="mt-3" disabled={busy} onClick={() => void act(() => acceptCustomerSavedPlaces(page.id))} variant="secondary">That is right</Button> : null}
            </>) : null}
            {page.by_hand.length ? part("Decided by hand", <ul>{page.by_hand.map((item) => (
              <li className="flex min-h-11 flex-wrap items-center gap-x-3" key={item.client_code}>
                <button className={cn(LINK, "text-left")} onClick={() => onOpenClient(item.client_code)} type="button">{item.name ?? item.client_code}</button>
                <span className="min-w-0 flex-1 text-[13px] text-task-text-muted">{item.added ? "Added" : "Removed"} by {item.by ?? "someone"}, {formatDate(item.at)}</span>
                {page.can_change ? <button className={LINK} disabled={busy} onClick={() => void act(() => chooseCustomerSavedFilter(page.id, [item.client_code], null))} type="button">Take back</button> : null}
              </li>))}</ul>) : null}
            {part("Changes", <ul className="space-y-3">{page.history.map((item) => (
              <li key={item.version}>
                <span className="block font-semibold">{customerSavedChangeText(item.change)}{item.change === "renamed" || item.change === "created" ? `: ${item.name}` : ""}</span>
                <span className="block text-[13px] text-task-text-muted">{item.by ?? "Someone"}, {formatDate(item.at)}</span>
                <span className="block break-words text-[13px]">{words(item.rule)}{item.shared ? " · for everyone" : ""}{item.keep_out ? " · kept out of All clients" : ""}</span>
                {page.can_change && item.version !== page.version && !item.deleted ? <button className={LINK} disabled={busy} onClick={() => void act(() => revertCustomerSavedFilter(page.id, page.version, item.version))} type="button">Go back to this</button> : null}
              </li>))}</ul>)}
          </>
        )}
      </div>
    </Drawer>
  );
}

/** "Add to ..." and "Remove from ..." for the ticked clients: a person's word, for the filters that keep clients out. */
export function SavedFilterByHand({ codes, saved, onDone }: { codes: readonly string[]; saved: CustomerSavedFilters; onDone: () => void }) {
  const [status, setStatus] = useState<string | null>(null);
  const filters = saved.filters.filter((filter) => filter.keep_out && filter.can_change);
  if (!filters.length) return null;
  const choose = async (filter: CustomerSavedFilter, added: boolean) => {
    try { setStatus(byHandText(filter, await chooseCustomerSavedFilter(filter.id, codes, added), added)); forgetKeptOutTags(); onDone(); } catch (reason: unknown) { setStatus(errorMessage(reason)); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <ActionMenu items={filters.flatMap((filter) => [{ label: `Add to ${filter.name}`, onSelect: () => void choose(filter, true) }, { label: `Remove from ${filter.name}`, onSelect: () => void choose(filter, false) }])} label="Add or remove">Add or remove</ActionMenu>
      {status ? <span aria-live="polite" className="text-[13px] text-task-text">{status}</span> : null}
    </span>
  );
}
const byHandText = (filter: CustomerSavedFilter, changed: number, added: boolean) => `${changed === 1 ? "1 client" : `${n(changed)} clients`} ${added ? "added to" : "removed from"} ${filter.name}.`;

/** The same for one client, from their page. */
export function SavedFilterClientDialog({ code, name, onClose }: { code: string; name: string; onClose: () => void }) {
  const [state, setState] = useState<{ filters: readonly CustomerSavedFilter[]; inside: readonly (string | null)[] } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    Promise.all([loadCustomerSavedFilters(), loadCustomerKeptOutTags([code])])
      .then(([saved, tags]) => { if (current) setState({ filters: saved.filters.filter((filter) => filter.keep_out && filter.can_change), inside: tags[code] ?? [] }); })
      .catch((reason: unknown) => { if (current) setStatus(errorMessage(reason)); });
    return () => { current = false; };
  }, [code, round]);
  const choose = async (filter: CustomerSavedFilter, added: boolean) => {
    setBusy(true);
    try { setStatus(byHandText(filter, await chooseCustomerSavedFilter(filter.id, [code], added), added)); forgetKeptOutTags(); setRound((value) => value + 1); } catch (reason: unknown) { setStatus(errorMessage(reason)); } finally { setBusy(false); }
  };
  return (
    <Modal onClose={onClose} title={`Saved filters of ${name}`}>
      <div className="text-sm text-task-text">
        {status ? <p aria-live="polite" className="mb-2">{status}</p> : null}
        {!state ? status ? null : <SkeletonRows label="Loading the saved filters" rows={2} /> : state.filters.length ? (
          <ul className="divide-y divide-task-border">{state.filters.map((filter) => {
            const inside = state.inside.includes(filter.name);
            return <li className="flex min-h-14 items-center gap-3 py-1" key={filter.id}><span className="min-w-0 flex-1 break-words font-semibold">{filter.name}<span className="block text-[13px] font-normal text-task-text-muted">{inside ? "Kept out of All clients" : "Not in it"}</span></span>
              <Button disabled={busy} onClick={() => void choose(filter, !inside)} variant="secondary">{inside ? `Remove from ${filter.name}` : `Add to ${filter.name}`}</Button></li>;
          })}</ul>
        ) : <p>No saved filter keeps clients out of All clients.</p>}
      </div>
    </Modal>
  );
}
