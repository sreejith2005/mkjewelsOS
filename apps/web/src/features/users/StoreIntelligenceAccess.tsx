import { useState } from "react";
import type { SiAccess, SiAccessLevel } from "@jewelos/core";
import { fetchSiAccess, saveSiAccess } from "@jewelos/data/recordingLive";
import { Button } from "@/components/ui";
import { useLoad } from "@/features/storeIntelligence/useLoad";

const LEVELS: readonly (readonly [SiAccessLevel, string, string])[] = [["none", "Nothing", "The section is not shown."], ["own", "Own performance", "Own chats, follow-ups and progress."], ["stores", "Alerts and chats of stores", "Live chats, alerts, reviews, team and reports of the stores ticked."], ["all", "Everything", "All stores, and what it costs."]];

/** What one person sees of Store Intelligence (migration 0688): one choice, saved at once into the same permissions as the page around it. */
export function StoreIntelligenceAccess({ profileId, onSaved }: { profileId: string; onSaved: () => void }) {
  const { data, reload } = useLoad(() => fetchSiAccess(profileId), [profileId]);
  return data ? <Choice access={data} key={JSON.stringify(data)} onSaved={() => { reload(); onSaved(); }} profileId={profileId} /> : null;
}

function Choice({ access: a, profileId, onSaved }: { access: SiAccess; profileId: string; onSaved: () => void }) {
  const [level, setLevel] = useState(a.choice); const [stores, setStores] = useState<readonly string[]>(a.branch_ids.length ? a.branch_ids : [a.home_branch_id]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const locked = a.fixed || a.self || busy;
  const save = async (next: SiAccessLevel | null) => { setBusy(true); setError(null); try { await saveSiAccess(profileId, next, next === "stores" ? stores : []); onSaved(); } catch (cause) { setError((cause as Error).message); setBusy(false); } };
  const changed = level !== a.choice || (level === "stores" && [...stores].sort().join() !== [...a.branch_ids].sort().join());
  return <fieldset className="rounded-2xl border border-gold/40 p-4" disabled={locked}>
    <legend className="px-1 text-sm font-semibold text-task-text">Store Intelligence</legend>
    {LEVELS.map(([id, name, note]) => <div key={id}><label className="flex min-h-14 items-center gap-3 text-sm text-task-text"><input checked={level === id} className="size-5 shrink-0 accent-gold" name={`si-${profileId}`} onChange={() => setLevel(id)} type="radio" /><span><b>{name}</b><span className="block text-task-text-muted">{note}</span></span></label>
    {id === level && id === "stores" ? <div aria-label="Stores" className="grid gap-x-4 pl-8 sm:grid-cols-2" role="group">{a.stores.map((store) => <label className="flex min-h-11 items-center gap-3 text-sm text-task-text" key={store.id}><input checked={stores.includes(store.id)} className="size-5 shrink-0 accent-gold" onChange={() => setStores((now) => (now.includes(store.id) ? now.filter((id) => id !== store.id) : [...now, store.id]))} type="checkbox" />{store.name}</label>)}</div> : null}</div>)}
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    {a.fixed ? <p className="text-sm text-task-text-muted">A Super Admin sees everything.</p> : <div className="mt-2 flex flex-wrap items-center gap-2"><Button disabled={locked || !changed || (level === "stores" && !stores.length)} onClick={() => void save(level)} type="button">{busy ? "Saving…" : "Save"}</Button>
      {a.by_role ? <span className="text-sm text-task-text-muted">Now decided by the role.</span> : <Button onClick={() => void save(null)} type="button" variant="ghost">Let the role decide</Button>}</div>}
  </fieldset>;
}
