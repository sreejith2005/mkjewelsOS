import { useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardList, Search, UserPlus, UserRound } from "lucide-react";
import { crmV2ClientPath, customerProfilePath, daysAgoLabel } from "@jewelos/core";
import { lookupCrmV2Walkin, type CrmV2Lookup, type CrmV2LookupPerson } from "@jewelos/data/customers/crmV2";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill, type PillTone } from "@/features/customers/crmUi";
import type { CrmWorkspaceInfo } from "@/features/crm/api";
import { formatPhone } from "@/features/crm/CrmShared";
import { SameDayVisits, useWalkinRegister } from "./walkinRegister";

const LOOKUP_DELAY_MS = 250;
const TYPE_TONE: Record<CrmV2LookupPerson["type"], PillTone> = { Client: "success", "Probable buyer": "gold", Lead: "neutral" };

/** Look up from 7 digits of a number, or 3 characters of a name or an ID (the server answers from 6 and 2). */
export function crmV2LookupReady(text: string): boolean {
  const typed = text.trim();
  if (!typed) return false;
  return /[a-z]/i.test(typed) ? typed.length >= 3 : typed.replace(/\D/g, "").length >= 7;
}

/**
 * Find a client by number, name or ID (owner 2026-12-14): up to three people show while typing, CRM V2 customers
 * first and then, when linked, the main client database. Each has Add walk-in and Open 360; a whole new number,
 * also from another country, adds a new client with just a name. Opened from the New Walk-in dialog.
 */
export function WalkinBox({ stores, initial, branch, onBranch, origin, canRegister, navigate, onRegistered }: {
  stores: CrmWorkspaceInfo["register_branches"]; initial: string; canRegister: boolean; navigate: (to: string) => void; onRegistered: () => void;
  branch: string; onBranch: (branch: string) => void;
  /** From Purchase shifted: the earlier visit this one continues. */
  origin?: string | null;
}) {
  const [text, setText] = useState(initial);
  const [lookup, setLookup] = useState<CrmV2Lookup | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const walkin = useWalkinRegister({ branch, origin, navigate, onRegistered });
  const { busy, error, pending, register, reset } = walkin;
  const [newName, setNewName] = useState("");
  const latest = useRef(0);
  const ready = crmV2LookupReady(text);

  useEffect(() => {
    // Every keystroke makes the answer in flight obsolete; only the newest is shown.
    const request = ++latest.current;
    reset();
    if (!ready) { setLookup(null); setLooking(false); setLookupError(null); return; }
    setLooking(true);
    const timer = window.setTimeout(() => {
      lookupCrmV2Walkin(text.trim())
        .then((value) => { if (request === latest.current) { setLookup(value); setLookupError(null); } })
        .catch((caught: unknown) => { if (request === latest.current) setLookupError(errorMessage(caught)); })
        .finally(() => { if (request === latest.current) setLooking(false); });
    }, LOOKUP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, ready, reset]);

  const people = lookup?.people ?? [];
  const typedPhone = lookup?.phone ?? null;
  const known = typedPhone ? people.some((person) => person.phone === typedPhone) : true;
  const addNew = (event: FormEvent) => { event.preventDefault(); if (typedPhone) void register("new", newName, typedPhone); };

  return (
    <section aria-label="Add walk-in" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">Mobile number, name or client ID</span>
          <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-task-text-muted" />
                    <input aria-label="Mobile number, name or client ID" autoComplete="off" autoFocus className="field min-h-12 pl-11 text-base"
            maxLength={80} onChange={(event) => setText(event.target.value)} placeholder="Mobile number, name or client ID" type="search" value={text} />
        </label>
        {stores.length > 1 ? (
          <select aria-label="Store" className="field min-h-12 sm:w-56" onChange={(event) => onBranch(event.target.value)} value={branch}>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        ) : null}
      </div>

      {origin ? <Notice>This walk-in is linked to the earlier Purchase shifted visit.</Notice> : null}
      {!canRegister || !stores.length ? <Notice>You can look people up and open their 360. Adding walk-ins needs walk-in access at a store.</Notice> : null}
      {lookupError ? <Notice tone="danger">{lookupError}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}

      <div aria-busy={looking} aria-live="polite" className={cn("space-y-2 transition-opacity motion-reduce:transition-none", looking && people.length > 0 && "opacity-70")}>
        {pending ? <SameDayVisits navigate={navigate} walkin={walkin} /> : null}

        {ready ? people.map((person) => {
          const phone = person.phone ?? typedPhone;
          const key = `${person.store}:${person.client_code}`;
          const last = daysAgoLabel(person.last_contacted_at);
          return (
            <article className="flex flex-col gap-3 rounded-xl border border-task-border bg-task-bg p-3 sm:flex-row sm:items-center sm:p-4" key={key}>
              <span className="flex min-w-0 flex-1 items-start gap-3">
                <span aria-hidden className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-task-muted text-task-text-muted"><UserRound className="h-5 w-5" /></span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-semibold text-task-text">{person.name ?? "No name"}</span>
                    <Pill tone={TYPE_TONE[person.type]}>{person.type}</Pill>
                    {person.store === "main" ? <Pill tone="muted">Main database</Pill> : null}
                  </span>
                  <span className="block truncate text-sm text-task-text-muted">
                    {[phone ? formatPhone(phone) : null, person.client_code, person.city, last ? `Last visit ${last.toLowerCase()}` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </span>
              <span className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
                <Button className="min-h-11" disabled={!canRegister || !stores.length || !phone || !person.name || !!busy}
                  onClick={() => void register(key, person.name ?? "", phone ?? "", null, person.client_code)} title={!phone ? "No mobile number: type it in the box" : undefined}>
                  <ClipboardList aria-hidden className="h-4 w-4" />{busy === key ? "Adding…" : "Add walk-in"}
                </Button>
                <Button className="min-h-11" onClick={() => navigate(person.store === "v2" ? crmV2ClientPath(person.client_code) : customerProfilePath(person.client_code))} variant="secondary">
                  Open 360
                </Button>
              </span>
            </article>
          );
        }) : null}

        {ready && typedPhone && !known && lookup ? (
          <form className="flex flex-col gap-3 rounded-xl border border-dashed border-gold/50 bg-gold/5 p-3 sm:flex-row sm:items-center sm:p-4" onSubmit={addNew}>
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-task-text"><UserPlus className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-task-text">New client · {formatPhone(typedPhone)}</span>
                <input aria-label="Client name" autoComplete="off" className="field mt-1 min-h-10" maxLength={120} onChange={(event) => setNewName(event.target.value)} placeholder="Client name" value={newName} />
              </span>
            </span>
            <Button className="min-h-11" disabled={!canRegister || !stores.length || !newName.trim() || !!busy} type="submit">
              <ClipboardList aria-hidden className="h-4 w-4" />{busy === "new" ? "Adding…" : "Add walk-in"}
            </Button>
          </form>
        ) : null}

        {ready && lookup && !looking && !people.length && !typedPhone ? (
          <p className="px-1 text-sm text-task-text-muted">No one found. Type the full mobile number to add a new client.</p>
        ) : null}
        {ready && looking && !lookup ? <p className="px-1 text-sm text-task-text-muted">Looking…</p> : null}
      </div>
    </section>
  );
}
