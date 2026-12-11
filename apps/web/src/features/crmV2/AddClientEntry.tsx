import { useState, type FormEvent } from "react";
import { ClipboardList, Search, UserRound, UserSearch } from "lucide-react";
import { crmV2ClientPath, crmWalkinRegisterPath, hasPermission } from "@jewelos/core";
import { findCrmV2ByPhone, type CrmV2PhoneMatch, type CrmV2PhoneSearch } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { Drawer, ErrorPanel, Pill } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { MainDatabaseNote } from "./MainDatabaseNote";
import { formatPhone } from "@/features/crm/CrmShared";

/**
 * + Add client entry (CRM V2, owner brief 2026-12-10): search a mobile number
 * in the customer database, see everyone holding it, then start a walk-in or
 * open their Client 360. No registration step: a new customer is created when
 * the walk-in form is submitted, through the existing walk-in register.
 */
export function AddClientEntry({ onClose, navigate }: { onClose: () => void; navigate: (to: string) => void }) {
  const auth = useOptionalAuth();
  const canWalkin = !!auth?.access && hasPermission(auth.access, "crm.walkin");
  const [phone, setPhone] = useState("");
  const [searched, setSearched] = useState<Readonly<{ typed: string; result: CrmV2PhoneSearch }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const typed = phone.trim();
    if (typed.replace(/\D/g, "").length < 10) { setError("Enter the customer's full mobile number."); setSearched(null); return; }
    setBusy(true); setError(null);
    try {
      setSearched({ typed, result: await findCrmV2ByPhone(typed) });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const go = (to: string) => { onClose(); navigate(to); };
  const result = searched?.result ?? null;
  const matches = result?.matches ?? [];

  return (
    <Drawer description="Search CRM V2 customers by mobile number" onClose={onClose} title="Add client entry" width="lg">
      <form className="flex items-end gap-2" onSubmit={(event) => void search(event)}>
        <label className="min-w-0 flex-1">
          <span className="label">Mobile number</span>
          <input autoComplete="off" className="field" data-autofocus inputMode="tel" maxLength={20} onChange={(event) => setPhone(event.target.value)} placeholder="98200 12345" type="tel" value={phone} />
        </label>
        <Button disabled={busy} type="submit"><Search aria-hidden className="h-4 w-4" />{busy ? "Searching…" : "Search"}</Button>
      </form>
      {error ? <div className="mt-3"><ErrorPanel message={error} /></div> : null}

      {result && !result.valid ? <p className="mt-4 text-sm text-task-text-muted">That is not a mobile number. Check the digits and search again.</p> : null}

      {result?.valid && matches.length ? (
        <section aria-label="Customers with this number" className="mt-4 space-y-3">
          <p className="text-sm text-task-text-muted">
            {matches.length === 1 ? "One customer holds " : `${matches.length} customers hold `}{formatPhone(result.phone)}
            {matches.length > 1 ? ". Choose the right person; a shared family number is never merged on its own." : "."}
          </p>
          {matches.map((match) => (
            <MatchCard canWalkin={canWalkin} key={match.client_id} match={match}
              onOpen={() => go(crmV2ClientPath(match.client_code))}
              onWalkin={() => go(crmWalkinRegisterPath({ phone: searched?.typed ?? "", name: match.name }))} />
          ))}
        </section>
      ) : null}

      {result?.valid ? <div className="mt-3"><MainDatabaseNote navigate={go} phone={result.phone} /></div> : null}

      {result?.valid && !matches.length ? (
        <section aria-label="No customer found" className="mt-4 rounded-xl border border-task-border bg-task-muted p-4">
          <p className="flex items-center gap-2 font-semibold text-task-text"><UserSearch aria-hidden className="h-4 w-4" />No matching customer found.</p>
          <p className="mt-1 text-sm text-task-text-muted">
            {canWalkin
              ? "Start a walk-in entry with this number. The customer is created when the walk-in form is submitted; there is no separate registration."
              : "Nobody holds this number yet. Walk-in entries need the \"Register walk-ins\" permission."}
          </p>
          {canWalkin ? (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1">
                <span className="label">Customer name</span>
                <input autoComplete="off" className="field" maxLength={120} onChange={(event) => setNewName(event.target.value)} placeholder="As the customer says it" value={newName} />
              </label>
              <Button onClick={() => go(crmWalkinRegisterPath({ phone: searched?.typed ?? "", name: newName.trim() || null }))} type="button">
                <ClipboardList aria-hidden className="h-4 w-4" />Start walk-in entry
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </Drawer>
  );
}

function MatchCard({ match, canWalkin, onOpen, onWalkin }: { match: CrmV2PhoneMatch; canWalkin: boolean; onOpen: () => void; onWalkin: () => void }) {
  const facts: readonly [string, string | null][] = [
    ["Client ID", match.client_code],
    ["City", match.city],
    ["Customer type", match.customer_type ? titleCase(match.customer_type) : null],
    ["Original source", match.original_source],
    ["Last interaction", match.last_interaction_at ? formatDate(match.last_interaction_at) : null],
    ["Last visited branch", match.last_branch],
  ];
  return (
    <article className="rounded-xl border border-task-border bg-task-bg p-4" data-testid="crm-v2-match">
      <div className="flex flex-wrap items-center gap-2">
        <UserRound aria-hidden className="h-4 w-4 text-task-text-muted" />
        <h3 className="min-w-0 truncate text-base font-semibold text-task-text">{match.name ?? "Name not given"}</h3>
        {match.franchise ? <Pill tone="muted">{match.franchise}</Pill> : null}
        {match.verify_status === "verified" ? <Pill tone="success">Verified</Pill> : null}
      </div>
      {match.other_names.length ? <p className="mt-0.5 text-xs text-task-text-muted">Also known as {match.other_names.join(", ")}</p> : null}
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div className="min-w-0" key={label}>
            <dt className="text-xs text-task-text-muted">{label}</dt>
            <dd className="truncate font-medium text-task-text">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        {canWalkin ? <Button onClick={onWalkin} type="button"><ClipboardList aria-hidden className="h-4 w-4" />Walk-in entry</Button> : null}
        <Button onClick={onOpen} type="button" variant={canWalkin ? "ghost" : "primary"}>View Client 360°</Button>
      </div>
    </article>
  );
}
