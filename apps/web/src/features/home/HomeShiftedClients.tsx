import { useEffect, useState } from "react";
import { ArrowRight, CalendarPlus, Phone, Store, UserPlus } from "@/components/icons";
import { toast } from "sonner";
import { crmV2ClientPath, crmV2PurchaseShiftedPath, crmV2WalkinPath, isMaskedPhone } from "@jewelos/core";
import { loadCrmPurchaseShifted, type CrmShiftPage, type CrmShiftRow } from "@jewelos/data/customers/crmWorkspace";
import { Button } from "@/components/ui";
import { AppLink, formatPhone, indiaToday } from "@/features/crm/CrmShared";
import { FollowUpDrawer } from "@/features/crmV2/Client360Actions";
import { formatDate, formatDateTime } from "@/features/customers/format";

/** How far back Home looks; the full list is in CRM V2 › Purchase Shifted. */
const DAYS = 60;
const SHOWN = 5;

/** An ISO day some days earlier. */
export function daysBefore(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** Who still has to be brought to the store: not there since, nor in its queue now; people nobody follows up come first. */
export function shiftedToCall(rows: readonly CrmShiftRow[]): CrmShiftRow[] {
  const waiting = rows.filter((row) => !row.visited_at && row.queue_status !== "pending");
  // One row for a client shifted on more than one visit: the newest, as the server orders them.
  const once = waiting.filter((row, index) => waiting.findIndex((other) => other.client_code === row.client_code) === index);
  return [...once.filter((row) => !row.follow_up), ...once.filter((row) => row.follow_up)];
}

/**
 * "Clients shifted to your store" (owner 2026-12-15): clients who visited another store and chose to buy at the
 * signed-in person's store, so that store calls them, sets a follow-up and adds the walk-in when they come. It is
 * the same read as CRM V2 › Purchase Shifted, for the person's own store. Nothing shows when nobody is waiting or
 * the read fails: it is an extra on Home, and the full list keeps its own error message.
 */
export function HomeShiftedClients({ branchId, branchName, onNavigate, refreshSignal }: Readonly<{ branchId: string; branchName: string; onNavigate: (path: string) => void; refreshSignal: number }>) {
  const [page, setPage] = useState<{ branchId: string; data: CrmShiftPage } | null>(null);
  const [round, setRound] = useState(0);
  const [following, setFollowing] = useState<CrmShiftRow | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    loadCrmPurchaseShifted({ destination: branchId, from: daysBefore(indiaToday(), DAYS) }, 0)
      .then((data) => { if (alive) setPage({ branchId, data }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [branchId, refreshSignal, round]);

  const data = page?.branchId === branchId ? page.data : null;
  const clients = data ? shiftedToCall(data.rows) : [];
  if (!data || (!clients.length && !following)) return null;
  // The server sends 50 visits at a time; past that the count here would be too low, so it is marked.
  const more = data.total > data.rows.length;
  const shown = all ? clients : clients.slice(0, SHOWN);
  const addWalkin = (row: CrmShiftRow) => onNavigate(crmV2WalkinPath(row.phone && !isMaskedPhone(row.phone) ? row.phone : row.client_code, { branch: row.destination_branch_id, origin: row.interaction_id }));
  return (
    <section aria-labelledby="home-shifted-heading" className="ds-card p-4 shadow-card sm:p-5">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-extrabold tracking-[-0.02em] sm:text-lg" id="home-shifted-heading"><Store aria-hidden className="size-4 shrink-0 text-gold-secondary" />Clients shifted to {branchName}</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">{clients.length}{more ? "+" : ""} to call. They visited another store and want to buy at yours.</p>
        </div>
        <button className="group inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/10 sm:px-3" onClick={() => onNavigate(crmV2PurchaseShiftedPath(branchId))} type="button">View all<ArrowRight aria-hidden className="size-4" /></button>
      </div>
      <ul aria-label={`Clients shifted to ${branchName}`} className="divide-y divide-task-border">
        {shown.map((row) => {
          const name = row.client_name || row.client_code;
          const digits = row.phone && !isMaskedPhone(row.phone) ? row.phone.replace(/\D/g, "") : null;
          return (
            <li className="flex flex-col gap-2.5 py-3 lg:flex-row lg:items-center lg:gap-4" key={row.client_code}>
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2"><AppLink className="text-[15px]" href={crmV2ClientPath(row.client_code)} navigate={onNavigate}>{name}</AppLink><span className="text-xs text-task-text-muted">{formatPhone(row.phone)}</span></p>
                <p className="text-task-text-muted">From {row.source_branch} · {formatDate(row.occurred_at)}{row.crm && row.crm !== "Not recorded" ? ` · CRM ${row.crm}` : ""}</p>
                {row.requirement ? <p className="line-clamp-2 break-words text-task-text">Looking for: {row.requirement}</p> : null}
                {row.follow_up ? <p className="font-semibold text-gold-secondary">Follow-up {formatDateTime(row.follow_up.due_at)}{row.follow_up.assigned_to ? ` · ${row.follow_up.assigned_to}` : ""}</p> : null}
              </div>
              <div className={`grid shrink-0 gap-2 ${digits ? "grid-cols-[1fr_1.35fr_1.15fr]" : "grid-cols-2"} lg:flex`}>
                {digits ? <a aria-label={`Call ${name}`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-gold-sheen px-3 text-sm font-semibold text-on-gold sm:min-h-10" href={`tel:+${digits}`}><Phone aria-hidden className="size-4" />Call</a> : null}
                <Button aria-label={`Create follow-up for ${name}`} className="min-h-11 gap-1.5 whitespace-nowrap px-1.5 sm:min-h-10 sm:px-3" onClick={() => setFollowing(row)} type="button" variant="secondary"><CalendarPlus aria-hidden className="size-4" />Follow-up</Button>
                <Button aria-label={`Add walk-in for ${name}`} className="min-h-11 gap-1.5 whitespace-nowrap px-1.5 sm:min-h-10 sm:px-3" onClick={() => addWalkin(row)} type="button" variant="secondary"><UserPlus aria-hidden className="size-4" />Walk-in</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {clients.length > SHOWN ? <button aria-expanded={all} className="min-h-11 w-full rounded-lg text-sm font-semibold text-gold-secondary hover:bg-gold/10" onClick={() => setAll((value) => !value)} type="button">{all ? "Show fewer" : `Show ${clients.length - SHOWN} more`}</button> : null}
      {following ? <FollowUpDrawer clientCode={following.client_code} clientName={following.client_name || following.client_code} onClose={() => setFollowing(null)} onDone={() => { toast.success("Follow-up saved"); setRound((value) => value + 1); }} /> : null}
    </section>
  );
}
