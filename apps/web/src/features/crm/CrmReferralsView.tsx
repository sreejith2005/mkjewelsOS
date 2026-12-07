import { useEffect, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  customerProfilePath,
} from "@jewelos/core";
import { REFERRAL_MAX_ROWS, referralRowProblems, type ReferralRowDraft } from "@jewelos/core/crmWorkspace";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDateTime } from "@/features/customers/format";
import { CrmPageHeader, EmptyState, Pager, Panel, Pill, Segmented } from "@/features/customers/crmUi";
import { CRM_PAGE_SIZE, addCrmReferrals, loadCrmReferrals, type CrmReferralResult, type CrmWorkspaceInfo } from "./api";
import { AppLink, ReadState, formatPhone, useCrmWorkspace, useDebounced, useServerRead } from "./CrmShared";

const EMPTY_ROW: ReferralRowDraft = { name: "", phone: "" };
const RESULT_LABEL = { added: "Added", duplicate: "Already referred", invalid: "Number not valid", same_as_giver: "Same as the giver" } as const;

/**
 * Add referrals (owner brief 2026-12-07): one giver and up to 20 referred
 * people per save. The server finds or creates each person in the customer
 * master, links the giver as referrer and skips repeats.
 */
export function CrmReferralsView({ navigate }: { navigate: (to: string) => void }) {
  const workspace = useCrmWorkspace();
  return (
    <div>
      <CrmPageHeader title="Add referrals" meta="People an existing client refers" />
      <ReadState error={workspace.error} hasData={!!workspace.info} label="Loading" loading={!workspace.info && !workspace.error} onRetry={workspace.reload}>
        {workspace.info ? (
          <div className="grid gap-8 xl:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
            <ReferralForm info={workspace.info} navigate={navigate} />
            <ReferralList navigate={navigate} />
          </div>
        ) : null}
      </ReadState>
    </div>
  );
}

function ReferralForm({ info, navigate }: { info: CrmWorkspaceInfo; navigate: (to: string) => void }) {
  const [giverMode, setGiverMode] = useState<"code" | "contact">("contact");
  const [giverCode, setGiverCode] = useState("");
  const [giverName, setGiverName] = useState("");
  const [giverPhone, setGiverPhone] = useState("");
  const [branch, setBranch] = useState(() => info.branches.find((item) => item.id === info.home_branch_id)?.id ?? info.branches[0]?.id ?? "");
  const [crm, setCrm] = useState("");
  const [salesperson, setSalesperson] = useState("");
  const [rows, setRows] = useState<ReferralRowDraft[]>([EMPTY_ROW, EMPTY_ROW, EMPTY_ROW]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CrmReferralResult | null>(null);
  const staff = info.staff.filter((person) => !branch || person.branch_id === branch);
  const setRow = (index: number, patch: Partial<ReferralRowDraft>) => setRows((current) => current.map((row, at) => at === index ? { ...row, ...patch } : row));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems = referralRowProblems(rows);
    if (giverMode === "code" ? !giverCode.trim() : !giverName.trim() || giverPhone.replace(/\D/g, "").length < 10) problems.unshift("Enter who gave the referrals.");
    if (!branch) problems.unshift("Choose the store.");
    if (problems.length) { setError(problems.join(" ")); return; }
    setBusy(true); setError(null);
    try {
      const done = await addCrmReferrals({
        ...(giverMode === "code" ? { giver_client_code: giverCode.trim().toUpperCase() } : { giver_name: giverName.trim(), giver_phone: giverPhone.trim() }),
        branch_id: branch, crm_user_id: crm || null, salesperson_user_id: salesperson || null,
        rows: rows.filter((row) => row.name.trim() || row.phone.trim()).map((row) => ({ name: row.name.trim(), phone: row.phone.trim() })),
      });
      setResult(done);
      setRows([EMPTY_ROW, EMPTY_ROW, EMPTY_ROW]);
      toast.success(`${done.added} referral${done.added === 1 ? "" : "s"} added${done.skipped ? `, ${done.skipped} skipped` : ""}.`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
      <Panel title="Who referred them">
        <Segmented className="mb-2" label="Giver" onChange={setGiverMode} options={[{ value: "contact", label: "Name and number" }, { value: "code", label: "Client code" }]} value={giverMode} />
        {giverMode === "code" ? (
          <label className="block"><span className="label">Client code</span><input className="field" onChange={(event) => setGiverCode(event.target.value)} placeholder="MKC-…" value={giverCode} /></label>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block"><span className="label">Name</span><input className="field" maxLength={120} onChange={(event) => setGiverName(event.target.value)} value={giverName} /></label>
            <label className="block"><span className="label">Mobile</span><input className="field" inputMode="tel" maxLength={20} onChange={(event) => setGiverPhone(event.target.value)} type="tel" value={giverPhone} /></label>
          </div>
        )}
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="block"><span className="label">Store</span>
            <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">CRM</span>
            <select className="field" onChange={(event) => setCrm(event.target.value)} value={crm}>
              <option value="">Not given</option>
              {staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">Salesperson</span>
            <select className="field" onChange={(event) => setSalesperson(event.target.value)} value={salesperson}>
              <option value="">Not given</option>
              {staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
        </div>
      </Panel>
      <Panel count={`${rows.length} / ${REFERRAL_MAX_ROWS}`} title="Referred people">
        <ul className="space-y-2">
          {rows.map((row, index) => (
            <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2" key={index}>
              <label className="block"><span className="label">Name {index + 1}</span><input className="field" maxLength={120} onChange={(event) => setRow(index, { name: event.target.value })} value={row.name} /></label>
              <label className="block"><span className="label">Mobile {index + 1}</span><input className="field" inputMode="tel" maxLength={20} onChange={(event) => setRow(index, { phone: event.target.value })} type="tel" value={row.phone} /></label>
              <Button aria-label={`Remove row ${index + 1}`} className="min-h-11 w-11 p-0" disabled={rows.length === 1} onClick={() => setRows((current) => current.filter((_, at) => at !== index))} type="button" variant="ghost"><Trash2 aria-hidden className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
        <Button className="mt-2 min-h-10" disabled={rows.length >= REFERRAL_MAX_ROWS} onClick={() => setRows((current) => [...current, EMPTY_ROW])} type="button" variant="secondary"><Plus aria-hidden className="h-4 w-4" />Add a row</Button>
      </Panel>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button className="min-h-11 w-full" disabled={busy} type="submit">{busy ? "Saving…" : "Save referrals"}</Button>
      {result ? (
        <Panel title="Saved">
          <p className="mb-2 text-sm text-task-text">{result.added} added, {result.skipped} skipped{result.giver_code ? <> · giver <AppLink href={customerProfilePath(result.giver_code)} navigate={navigate}>{result.giver_code}</AppLink></> : null}.</p>
          <ul className="divide-y divide-task-border text-sm">
            {result.rows.map((row, index) => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-1.5" key={`${row.phone}-${index}`}>
                <span>{row.client_code ? <AppLink href={customerProfilePath(row.client_code)} navigate={navigate}>{row.name || row.client_code}</AppLink> : row.name} · {formatPhone(row.phone)}</span>
                <Pill tone={row.result === "added" ? "success" : "warning"}>{RESULT_LABEL[row.result]}</Pill>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </form>
  );
}

function ReferralList({ navigate }: { navigate: (to: string) => void }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [q]);
  const read = useServerRead(() => loadCrmReferrals(q, page), [q, page]);
  return (
    <Panel count={read.data?.total} title="Referrals">
      <input aria-label="Search referrals" className="field mb-2" onChange={(event) => setText(event.target.value)} placeholder="Search name, number or code" type="search" value={text} />
      <ReadState error={read.error} hasData={!!read.data} label="Loading referrals" loading={read.loading} onRetry={read.reload}>
        {read.data && read.data.rows.length ? (
          <ul className="divide-y divide-task-border">
            {read.data.rows.map((row) => (
              <li className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_auto] sm:items-center sm:gap-3" key={row.id}>
                <span className="min-w-0">
                  <AppLink href={customerProfilePath(row.referral_code)} navigate={navigate}>{row.referral_name}</AppLink>
                  <span className="block truncate text-xs text-task-text-muted">{formatPhone(row.phone)} · {formatDateTime(row.created_at)}</span>
                </span>
                <span className="min-w-0 truncate text-task-text-muted">From <AppLink className="font-normal" href={customerProfilePath(row.giver_code)} navigate={navigate}>{row.giver_name || row.giver_code}</AppLink>{row.branch ? ` · ${row.branch}` : ""}</span>
                <span>{row.bought ? <Pill tone="success">Bought</Pill> : <Pill tone="muted">Not yet</Pill>}</span>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No referrals yet" />}
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
    </Panel>
  );
}
