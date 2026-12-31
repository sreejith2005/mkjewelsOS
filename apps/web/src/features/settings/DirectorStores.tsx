import { useEffect, useState } from "react";

/** Account: the stores a Director sees (0676). Everyone else sees their own store there, or all of them. */
export function DirectorStores({ branches, profileId }: Readonly<{ branches: readonly Readonly<{ id: string; name: string }>[]; profileId: string }>) {
  const [ids, setIds] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let live = true; setIds(null);
    void import("@jewelos/data/users/franchise").then((module) => module.loadMyOrgScope()).then((scope) => { if (live && !scope.companyScope && scope.authorities.includes("director")) setIds(scope.readableBranchIds); }).catch(() => undefined);
    return () => { live = false; };
  }, [profileId]);
  if (!ids) return null;
  const names = branches.filter((branch) => ids.includes(branch.id)).map((branch) => branch.name);
  return <section aria-label="Stores you can see" className="mt-5 rounded-2xl border border-gold/40 p-4"><h3 className="text-sm font-semibold text-task-text">Stores you can see</h3>
    {names.length ? <ul className="mt-2 flex flex-wrap gap-2">{names.map((name) => <li className="rounded-full bg-tint-gold px-3 py-1 text-sm font-semibold text-tint-gold-ink" key={name}>{name}</li>)}</ul> : null}
    <p className="mt-2 text-sm text-task-text-muted">Tasks, people, attendance and reports show only {names.length === 1 ? "this store" : "these stores"}. A Super Admin changes it in Users.</p></section>;
}
