import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CRM_STORE_PATHS } from "@jewelos/core";
import {
  copyFranchiseDefinition, loadFranchiseDefinitions, loadFranchiseSetup, saveFranchiseDefinition, saveFranchiseSection,
  type DefinitionKind, type FranchiseDefinition, type FranchiseSection, type FranchiseSetup,
} from "@jewelos/data/users/franchiseSetup";
import { Segmented } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";

const SECTIONS: readonly Readonly<{ id: FranchiseSection; label: string; href: string }>[] = [
  { id: "crm.v1.walkin_form", label: "CRM V1 walk-in form", href: CRM_STORE_PATHS.v1.formSetup },
  { id: "crm.v2.walkin_form", label: "CRM V2 walk-in form", href: CRM_STORE_PATHS.v2.formSetup },
  { id: "attendance.rules", label: "Attendance rules", href: "/attendance?tab=setup" },
  { id: "attendance.salary", label: "Salary slip details and letterhead", href: "/attendance?tab=salary&view=details" },
];
const KINDS = [{ id: "form", label: "Forms" }, { id: "fms", label: "Workflows" }] as const;
const SAME = [{ id: "same", label: "Same for all" }, { id: "different", label: "Different" }] as const;

/** One form or workflow as every franchise has it: a shared one, one of a franchise, or several linked together. */
type Entry = Readonly<{ key: string; items: readonly FranchiseDefinition[] }>;
function entriesOf(all: readonly FranchiseDefinition[], kind: DefinitionKind): Entry[] {
  const found = new Map<string, FranchiseDefinition[]>();
  for (const item of all) if (item.kind === kind) { const key = item.link_id ?? item.id; found.set(key, [...(found.get(key) ?? []), item]); }
  // A version added or taken away starts the row again.
  return [...found].map(([key, items]) => ({ key: [key, ...items.map((item) => item.id)].join(), items }));
}

/** Users > Franchises > Setup by franchise (0694, Super Admin): what is the same for every franchise and what differs. */
export function FranchiseSetupPanel() {
  const [data, setData] = useState<Readonly<{ setup: FranchiseSetup; all: readonly FranchiseDefinition[] }> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<DefinitionKind>("form");
  const [query, setQuery] = useState("");
  const load = useCallback(async () => {
    try {
      const setup = await loadFranchiseSetup();
      setData({ setup, all: setup.can_switch ? await loadFranchiseDefinitions() : [] }); setFailure(null);
    } catch (cause) { setFailure(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); await load(); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  if (failure) return <Notice tone="danger">{failure}</Notice>;
  // Nothing to choose with one franchise, or before the database has it.
  if (!data?.setup.can_switch || data.setup.franchises.length < 2) return null;
  const { setup, all } = data;
  const needle = query.trim().toLowerCase();
  const entries = entriesOf(all, kind).filter((entry) => !needle || entry.items.some((item) => item.name.toLowerCase().includes(needle)));
  return <div>
    <h3 className="text-sm font-semibold text-champagne">Setup by franchise</h3>
    <ul className="mt-2 divide-y divide-gold/10">{SECTIONS.map((section) => {
      const separate = setup.separate.includes(section.id);
      return <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={section.id}>
        <span className="text-sm text-white">{section.label}</span>
        <span className="flex flex-wrap items-center gap-2"><Segmented label={section.label} onChange={(next) => { if (!busy && (next === "different") !== separate && (next === "different" || window.confirm(`${section.label}: use the same setup for every franchise again?`))) void run(() => saveFranchiseSection(section.id, next === "different"), "Saved"); }} options={SAME} value={separate ? "different" : "same"} />
          <a className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-gold-secondary" href={section.href}>Open</a></span>
      </li>;
    })}</ul>
    <div className="mt-4 flex flex-wrap items-center gap-2"><Segmented label="Forms or workflows" onChange={setKind} options={KINDS} value={kind} />
      <input aria-label="Find a form or workflow" className="field w-full sm:w-64" onChange={(event) => setQuery(event.target.value)} placeholder="Find by name" type="search" value={query} /></div>
    {entries.length ? <ul className="mt-2 divide-y divide-gold/10">{entries.map((entry) => <DefinitionRow all={all.filter((item) => item.kind === kind)} busy={busy} entry={entry} key={entry.key} kind={kind} run={run} setup={setup} />)}</ul>
      : <p className="mt-2 text-sm text-soft-grey">Nothing found.</p>}
  </div>;
}

function DefinitionRow({ entry, all, kind, setup, busy, run }: Readonly<{ entry: Entry; all: readonly FranchiseDefinition[]; kind: DefinitionKind; setup: FranchiseSetup; busy: boolean; run: (work: () => Promise<unknown>, done: string) => Promise<void> }>) {
  const first = entry.items[0]!;
  const saved = Object.fromEntries(entry.items.flatMap((item) => item.franchise_id ? [[item.franchise_id, item.id]] : []));
  const separate = Object.keys(saved).length > 0;
  const [open, setOpen] = useState(separate);
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>(saved);
  const own = setup.franchises.filter((item) => chosen[item.id]);
  const changed = JSON.stringify(Object.entries(chosen).filter(([, id]) => id).sort()) !== JSON.stringify(Object.entries(saved).sort());
  const switchTo = (next: "same" | "different") => {
    if (busy || (next === "different") === open) return;
    if (next === "different") { setOpen(true); setChosen({ [setup.franchises[0]!.id]: first.id }); return; }
    if (!separate) { setOpen(false); return; }
    if (window.confirm(`Use "${first.name}" for every franchise?${entry.items.length > 1 ? " The other versions stay, each for its own franchise." : ""}`)) void run(() => saveFranchiseDefinition(kind, { everyone: first.id }), "The same for every franchise").then(() => setOpen(false));
  };
  return <li className="py-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words text-sm text-white">{first.name}{first.published ? "" : " (draft)"}</span>
      <Segmented label={`${first.name}, by franchise`} onChange={switchTo} options={SAME} value={open ? "different" : "same"} /></div>
    {open ? <div className="mt-2 space-y-2">{setup.franchises.map((franchise) => {
      // Duplicate from a version another franchise has here.
      const source = own.find((item) => item.id !== franchise.id);
      return <div className="flex flex-wrap items-end gap-2" key={franchise.id}>
        <label className="block min-w-0 flex-1 basis-56"><span className="label">{franchise.name} uses</span>
          <select className="field" onChange={(event) => setChosen({ ...chosen, [franchise.id]: event.target.value })} value={chosen[franchise.id] ?? ""}><option value="">None yet</option>
            {all.map((item) => <option key={item.id} value={item.id}>{item.name}{item.published ? "" : " (draft)"}</option>)}</select></label>
        {!chosen[franchise.id] && source ? <Button disabled={busy} onClick={() => void run(() => copyFranchiseDefinition(kind, chosen[source.id]!, source.id, franchise.id), kind === "form" ? `Duplicated for ${franchise.name}. Change its questions in Forms Library.` : `Duplicated for ${franchise.name} as a draft. Check its people in FMS, then publish it.`)} type="button" variant="secondary">Duplicate for {franchise.name}</Button> : null}
      </div>;
    })}
      {changed ? <Button disabled={busy || !own.length} onClick={() => void run(() => saveFranchiseDefinition(kind, Object.fromEntries(Object.entries(chosen).filter(([, id]) => id))), "Saved")} type="button">Save</Button> : null}
    </div> : null}
  </li>;
}
