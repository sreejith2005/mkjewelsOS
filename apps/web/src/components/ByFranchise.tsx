import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { copyFranchiseSection, loadFranchiseSetup, saveFranchiseSection, type FranchiseSection, type FranchiseSetup } from "@jewelos/data/users/franchiseSetup";
import { Segmented } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";

/**
 * A section's setup for every franchise, or each franchise's own (migration 0694). Super Admin switches it; the others
 * see it only once it differs, with the franchises they may set up. `children` gets the franchise on screen, null for
 * the common setup.
 */
export function ByFranchise({ section, children }: Readonly<{ section: FranchiseSection; children: (franchise: Readonly<{ id: string; name: string }> | null, setup: FranchiseSetup | null) => ReactNode }>) {
  const [setup, setSetup] = useState<FranchiseSetup | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  // A copy changes what is on screen: it is read again.
  const [round, setRound] = useState(0);
  const load = useCallback(() => loadFranchiseSetup().then((next) => { setSetup(next); setFailure(null); }, (cause: unknown) => setFailure(errorMessage(cause))), []);
  useEffect(() => { void load(); }, [load]);
  // The common setup is not shown in place of a franchise's own while that is unknown.
  if (failure) return <Notice tone="danger">{failure} <Button onClick={() => void load()} variant="ghost">Try again</Button></Notice>;
  if (!setup) return <p className="text-sm text-task-text-muted">Loading…</p>;
  const separate = setup.separate.includes(section);
  const franchise = setup.franchises.find((item) => item.id === chosen) ?? setup.franchises[0] ?? null;
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await work(); await load(); setRound((value) => value + 1); toast.success(done); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  const change = (next: "same" | "different") => {
    if (busy || (next === "different") === separate) return;
    if (next === "same" && !window.confirm("Use the same setup for every franchise again? What each franchise has is kept and comes back if you choose Different by franchise.")) return;
    void run(() => saveFranchiseSection(section, next === "different"), next === "different" ? "Each franchise now has its own copy" : "The same for every franchise");
  };
  const others = setup.franchises.filter((item) => item.id !== franchise?.id);
  return <div className="space-y-3">
    {setup.can_switch && setup.franchises.length > 1 ? <Segmented label="Setup by franchise" onChange={change} options={[{ id: "same", label: "Same for all" }, { id: "different", label: "Different by franchise" }]} value={separate ? "different" : "same"} /> : null}
    {separate && franchise ? <div className="flex flex-wrap items-center gap-2">
      <Segmented label="Franchise" onChange={setChosen} options={setup.franchises.map((item) => ({ id: item.id, label: item.name }))} value={franchise.id} />
      {setup.can_switch ? others.map((item) => <Button disabled={busy} key={item.id} onClick={() => { if (window.confirm(`Replace ${franchise.name}'s setup with a copy of ${item.name}'s?`)) void run(() => copyFranchiseSection(section, item.id, franchise.id), `Copied from ${item.name}`); }} type="button" variant="secondary">Copy from {item.name}</Button>) : null}
    </div> : null}
    {separate && !franchise ? <Notice>Each franchise has its own setup here. Ask a Super Admin to change it.</Notice>
      : <div className="space-y-3" key={`${separate ? franchise?.id : "all"}-${round}`}>{children(separate ? franchise : null, setup)}</div>}
  </div>;
}
