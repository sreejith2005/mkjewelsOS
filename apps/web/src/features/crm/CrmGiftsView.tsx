import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  crmCustomerPath,
} from "@jewelos/core";
import { GIFT_MAX_COUNT, validateGiftEntry } from "@jewelos/core/crmWorkspace";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDateTime } from "@/features/customers/format";
import { CrmPageHeader, Drawer, EmptyState, Pager, Panel, Pill } from "@/features/customers/crmUi";
import {
  CRM_PAGE_SIZE, loadCrmGifts, lookupCrmGiftClient, requestKey, resolveCrmGift, saveCrmGift,
  type CrmGiftLookup, type CrmGiftRow, type CrmWorkspaceInfo,
} from "./api";
import { AppLink, ReadState, formatPhone, useCrmWorkspace, useDebounced, useServerRead } from "./CrmShared";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

const money = (value: number) => value.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

/**
 * Offer gift data (owner brief 2026-12-07): one entry per client visit with
 * its gift certificates. A certificate number can be used once in the
 * company; an entry whose number is not yet a client stays unresolved until
 * it is linked.
 */
export function CrmGiftsView({ navigate }: { navigate: (to: string) => void }) {
  const workspace = useCrmWorkspace();
  const [round, setRound] = useState(0);
  return (
    <div>
      <CrmPageHeader title="Offer Gift Data" meta="Gift certificates given to clients" />
      <ReadState error={workspace.error} hasData={!!workspace.info} label="Loading" loading={!workspace.info && !workspace.error} onRetry={workspace.reload}>
        {workspace.info ? (
          <div className="grid gap-8 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
            <GiftForm info={workspace.info} navigate={navigate} onSaved={() => setRound((value) => value + 1)} />
            <GiftList info={workspace.info} navigate={navigate} round={round} />
          </div>
        ) : null}
      </ReadState>
    </div>
  );
}

function GiftForm({ info, navigate, onSaved }: { info: CrmWorkspaceInfo; navigate: (to: string) => void; onSaved: () => void }) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState(() => info.branches.find((item) => item.id === info.home_branch_id)?.id ?? info.branches[0]?.id ?? "");
  const [salesperson, setSalesperson] = useState("");
  const [amount, setAmount] = useState("");
  const [certificates, setCertificates] = useState("");
  const [lookup, setLookup] = useState<CrmGiftLookup>(null);
  const [key, setKey] = useState(requestKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settledPhone = useDebounced(phone.replace(/\D/g, ""), 500);
  useEffect(() => {
    let alive = true;
    if (settledPhone.length < 10) { setLookup(null); return; }
    lookupCrmGiftClient(settledPhone).then((found) => {
      if (!alive) return;
      setLookup(found);
      if (found?.found && found.name) setName((current) => current.trim() ? current : found.name ?? "");
    }).catch(() => { if (alive) setLookup(null); });
    return () => { alive = false; };
  }, [settledPhone]);
  const list = certificates.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
  const staff = info.staff.filter((person) => !branch || person.branch_id === branch);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems = validateGiftEntry({ clientName: name, phone, salespersonId: salesperson, branchId: branch, amount, certificates: list });
    if (problems.length) { setError(problems.slice(0, 4).join(" ")); return; }
    setBusy(true); setError(null);
    try {
      const saved = await saveCrmGift({
        idempotency_key: key, client_code: lookup?.found ? lookup.client_code ?? null : null, client_name: name.trim(), phone: phone.trim(),
        salesperson_user_id: salesperson, branch_id: branch, amount: Number(amount), certificates: list,
      });
      toast.success(`${saved.entry_code} saved${saved.resolved === false ? " (client to be linked)" : ""}.`);
      setPhone(""); setName(""); setAmount(""); setCertificates(""); setLookup(null); setKey(requestKey());
      onSaved();
    } catch (caught) {
      const code = (caught as { code?: string } | null)?.code;
      setError(code === "23505" ? "One of these certificate numbers is already used. Check the numbers." : errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="ds-card p-4 sm:p-5 space-y-3" noValidate onSubmit={(event) => void submit(event)}>
      <label className="block"><span className="label">Client mobile</span>
        <input autoComplete="off" className="field" inputMode="tel" maxLength={20} onChange={(event) => setPhone(event.target.value)} type="tel" value={phone} />
      </label>
      {lookup ? (
        lookup.found && lookup.client_code
          ? <p className="text-sm text-task-text-muted">Client <AppLink href={crmCustomerPath(lookup.client_code)} navigate={navigate}>{lookup.client_code}</AppLink><KeptOutTag className="ml-1.5 align-middle" code={lookup.client_code} />{lookup.gift_entries ? ` · ${lookup.gift_entries} earlier gift entries` : ""}</p>
          : <p className="text-sm text-task-text-muted">Not a client yet: the entry is saved and linked once the client is recorded.</p>
      ) : null}
      <label className="block"><span className="label">Client name</span><input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} /></label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block"><span className="label">Store</span>
          <select className="field" onChange={(event) => { setBranch(event.target.value); setSalesperson(""); }} value={branch}>
            {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Salesperson</span>
          <select className="field" onChange={(event) => setSalesperson(event.target.value)} value={salesperson}>
            <option value="">Choose</option>
            {staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
      </div>
      <label className="block"><span className="label">Purchase amount (₹)</span><input className="field" inputMode="decimal" min={0} onChange={(event) => setAmount(event.target.value)} step="0.01" type="number" value={amount} /></label>
      <label className="block"><span className="label">Certificate numbers ({list.length} / {GIFT_MAX_COUNT})</span>
        <textarea className="field min-h-24" onChange={(event) => setCertificates(event.target.value)} placeholder="One per line, or separated by commas" value={certificates} />
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button className="min-h-11 w-full" disabled={busy} type="submit">{busy ? "Saving…" : `Save ${list.length || ""} gift${list.length === 1 ? "" : "s"}`}</Button>
    </form>
  );
}

function GiftList({ info, navigate, round }: { info: CrmWorkspaceInfo; navigate: (to: string) => void; round: number }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [branch, setBranch] = useState("");
  const [unresolved, setUnresolved] = useState(false);
  const [page, setPage] = useState(0);
  const [resolving, setResolving] = useState<CrmGiftRow | null>(null);
  useEffect(() => { setPage(0); }, [q, branch, unresolved]);
  const read = useServerRead(() => loadCrmGifts({ ...(q ? { q } : {}), ...(branch ? { branch_id: branch } : {}), unresolved }, page), [q, branch, unresolved, page, round]);
  const totals = read.data?.totals;
  return (
    <Panel count={read.data?.total} title="Gift entries">
      <div className="mb-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto] sm:items-center">
        <input aria-label="Search gift entries" className="field" onChange={(event) => setText(event.target.value)} placeholder="Search name, number, code or certificate" type="search" value={text} />
        <select aria-label="Store" className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
          <option value="">All stores</option>
          {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input checked={unresolved} className="h-4 w-4 accent-gold" onChange={(event) => setUnresolved(event.target.checked)} type="checkbox" />Not linked</label>
      </div>
      {totals ? <p className="mb-2 text-xs text-task-text-muted">{totals.entries} entries · {totals.certificates} certificates · {money(totals.amount)}{totals.unresolved ? ` · ${totals.unresolved} not linked` : ""}</p> : null}
      <ReadState error={read.error} hasData={!!read.data} label="Loading gift entries" loading={read.loading} onRetry={read.reload}>
        {read.data && read.data.rows.length ? (
          <ul className="divide-y divide-task-border">
            {read.data.rows.map((row) => (
              <li className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_auto] sm:items-center sm:gap-3" key={row.entry_code}>
                <span className="min-w-0">
                  {row.client_code ? <AppLink href={crmCustomerPath(row.client_code)} navigate={navigate}>{row.client_name}</AppLink> : <span className="font-semibold">{row.client_name}</span>}
                  <span className="block truncate text-xs text-task-text-muted">{row.entry_code} · {formatPhone(row.phone)} · {formatDateTime(row.created_at)}</span>
                </span>
                <span className="min-w-0 text-task-text-muted">
                  <span className="block truncate">{row.branch} · {row.salesperson} · {money(row.amount)}</span>
                  <span className="block truncate text-xs" title={row.certificates.join(", ")}>{row.gift_count} gift{row.gift_count === 1 ? "" : "s"}: {row.certificates.join(", ")}</span>
                </span>
                <span className="flex flex-wrap gap-1.5 sm:justify-end">
                  {row.client_code ? <Pill tone="muted">Linked</Pill> : <Button className="min-h-9" onClick={() => setResolving(row)} variant="secondary">Link client</Button>}
                </span>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No gift entries" />}
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
      {resolving ? <ResolveDrawer entry={resolving} onClose={() => setResolving(null)} onDone={() => { setResolving(null); read.reload(); }} /> : null}
    </Panel>
  );
}

function ResolveDrawer({ entry, onClose, onDone }: { entry: CrmGiftRow; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { await resolveCrmGift(entry.entry_code, code.trim().toUpperCase()); toast.success("Gift entry linked."); onDone(); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <Drawer description={`${entry.client_name} · ${formatPhone(entry.phone)}`} onClose={onClose} title={`Link ${entry.entry_code}`}>
      <div className="space-y-3">
        <label className="block"><span className="label">Client code</span><input className="field" onChange={(event) => setCode(event.target.value)} placeholder="MKC-…" value={code} /></label>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button className="min-h-10" disabled={busy || !code.trim()} onClick={() => void save()}>Link</Button>
      </div>
    </Drawer>
  );
}
