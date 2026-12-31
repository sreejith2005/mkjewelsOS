import type { ComponentProps } from "react";
import { Switch } from "@/components/kit";
import { DirectorScopePicker } from "./DirectorScopePicker";

/**
 * Users: whether a Director sees chosen franchises and stores, or their own store only (owner 2026-12-31). Only people
 * who may choose franchises get this card (users.franchise_access); the database checks it again.
 */
export function FranchiseAccess({ on, onToggle, director, store, ...picker }: Readonly<{ on: boolean; onToggle: (on: boolean) => void; /** Their System role is Director. */ director: boolean; store: string | null }> & ComponentProps<typeof DirectorScopePicker>) {
  return <section aria-label="Franchise access" className="rounded-2xl border border-gold/40 p-4 sm:col-span-2 lg:col-span-3">
    <div className="flex items-center justify-between gap-4"><div className="min-w-0"><h3 className="text-sm font-semibold text-task-text">Franchise access</h3>
      <p className="text-sm text-task-text-muted">{on ? "Sees and manages only the franchises and stores ticked below." : director ? `Sees only their own store${store ? `: ${store}` : ""}.` : "Off. Their System role decides what they see."}</p></div>
      <Switch checked={on} label="Give franchise access" onChange={onToggle} /></div>
    {on ? <div className="mt-4"><DirectorScopePicker {...picker} /></div> : null}
  </section>;
}
