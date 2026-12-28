import { useEffect, useMemo, useRef, useState } from "react";
import { GitMerge, Undo2 } from "@/components/icons";
import {
  customerMergeRows, customerMergeTake, customerTypeLabel, formatPhone,
  type CustomerMergeCandidate, type CustomerMergeCompare, type CustomerMergeEntry, type CustomerMergeField, type CustomerMergeSide,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerMergeCandidates, loadCustomerMergeCompare, loadCustomerMerges, mergeCustomers, undoCustomerMerge } from "./api";
import { Drawer, ErrorPanel, Panel, SkeletonRows } from "./crmUi";
import { formatDate, formatDateTime } from "./format";
import { KeptOutTag } from "./KeptOutTag";

type Side = "a" | "b";

/**
 * "Merge with another customer" (migration 0546): find the other customer, compare the two side
 * by side, choose which record stays and which value stays where they differ, check, merge.
 * Everything of the other record moves to the one that stays; the merge can be undone.
 */
export function CustomerMergeDrawer({ clientCode, onClose, onMerged }: { clientCode: string; onClose: () => void; onMerged: (keptCode: string) => void }) {
  const [other, setOther] = useState<string | null>(null);
  return (
    <Drawer description="Use this when two records are the same person. Everything of the record that goes moves to the one that stays; its code still finds the customer. You can undo the merge." onClose={onClose}
      title={<span className="inline-flex items-center gap-2"><GitMerge aria-hidden className="h-4 w-4" />Merge with another customer</span>} width="xl">
      {other ? <MergeCompare codeA={clientCode} codeB={other} onBack={() => setOther(null)} onMerged={onMerged} />
        : <MergeFind clientCode={clientCode} onPick={setOther} />}
    </Drawer>
  );
}

function MergeFind({ clientCode, onPick }: { clientCode: string; onPick: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<CustomerMergeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  useEffect(() => {
    const mine = ++request.current;
    if (q.trim().length < 2) { setList(null); return; }
    const timer = window.setTimeout(() => {
      loadCustomerMergeCandidates(clientCode, q.trim())
        .then((value) => { if (mine === request.current) { setList(value); setError(null); } })
        .catch((reason: unknown) => { if (mine === request.current) setError(errorMessage(reason)); });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [clientCode, q]);
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-task-text" htmlFor="merge-find">Find the other customer</label>
      <input autoFocus className="field min-h-11" id="merge-find" onChange={(event) => setQ(event.target.value)} placeholder="Name, number, client, family or referral ID" value={q} />
      {error ? <ErrorPanel message={error} /> : null}
      {list && list.length === 0 ? <p className="text-sm text-task-text-muted">No other customer of this franchise matches.</p> : null}
      {list && list.length ? (
        <ul className="divide-y divide-task-border/70">
          {list.map((item) => (
            <li key={item.client_code}>
              <button className="flex min-h-11 w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-1 py-2 text-left hover:bg-gold/5" onClick={() => onPick(item.client_code)} type="button">
                <span className="font-semibold text-task-text">{item.name ?? "No name"}</span>
                <span className="text-xs tabular-nums text-task-text-muted">{item.client_code}</span>
                {item.phone ? <span className="text-sm tabular-nums text-task-text">{formatPhone(item.phone)}</span> : null}
                {item.city ? <span className="text-xs text-task-text-muted">{item.city}</span> : null}
                {item.same_family ? <span className="text-xs font-semibold text-gold-secondary">Same family</span> : null}
                {item.data_problems?.length ? <span className="text-xs font-semibold text-danger">Data problem</span> : null}
                <KeptOutTag code={item.client_code} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function MergeCompare({ codeA, codeB, onBack, onMerged }: { codeA: string; codeB: string; onBack: () => void; onMerged: (keptCode: string) => void }) {
  const [compare, setCompare] = useState<CustomerMergeCompare | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keep, setKeep] = useState<string | null>(null);
  const [pick, setPick] = useState<Record<string, Side>>({});
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"compare" | "check">("compare");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let current = true;
    loadCustomerMergeCompare(codeA, codeB)
      .then((value) => { if (current) { setCompare(value); setKeep(value.stays); } })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [codeA, codeB]);
  const rows = useMemo(() => (compare ? customerMergeRows(compare.fields) : []), [compare]);
  if (error && !compare) return <div className="space-y-3"><ErrorPanel message={error} /><Button onClick={onBack} variant="secondary">Choose another customer</Button></div>;
  if (!compare || !keep) return <SkeletonRows rows={6} />;
  const keepSide: Side = compare.a.client_code === keep ? "a" : "b";
  const goes = keepSide === "a" ? compare.b : compare.a;
  const chosen = (field: CustomerMergeField): Side => pick[field.key] ?? keepSide;
  const take = customerMergeTake(compare, keep, pick);
  const different = rows.filter((row) => row.match === "different");
  const merge = async () => {
    if (saving) return;
    setSaving(true); setError(null);
    try {
      const result = await mergeCustomers(keep, goes.client_code, take, reason.trim() || null);
      onMerged(result.kept);
    } catch (reason) { setError(errorMessage(reason)); setSaving(false); }
  };
  return (
    <div className="space-y-4">
      {compare.both_have_family ? <Notice tone="danger">Both customers belong to different families. After the merge the customer stays in one family; check the family afterwards.</Notice> : null}
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-task-text">Which record stays?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {([compare.a, compare.b] as const).map((side) => (
            <label className={cn("flex cursor-pointer gap-2 rounded-lg border p-3", keep === side.client_code ? "border-gold bg-gold/5" : "border-task-border")} key={side.client_code}>
              <input checked={keep === side.client_code} className="mt-1" name="merge-keep" onChange={() => { setKeep(side.client_code); setPick({}); }} type="radio" />
              <SideSummary side={side} suggested={compare.stays === side.client_code} />
            </label>
          ))}
        </div>
      </fieldset>

      {step === "compare" ? (
        <>
          <section>
            <h3 className="mb-1 text-sm font-semibold text-task-text">Fields</h3>
            <p className="mb-2 text-xs text-task-text-muted">Where they differ, choose the value that stays. A value only one record has is kept.</p>
            {rows.length === 0 ? <p className="text-sm text-task-text-muted">Neither record has field values.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
                    <th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">{compare.a.client_code}</th><th className="py-1 font-medium">{compare.b.client_code}</th>
                  </tr></thead>
                  <tbody className="divide-y divide-task-border/60">
                    {rows.map((row) => (
                      <tr className={cn(row.match === "different" && "bg-gold/5")} key={row.key}>
                        <th className="py-1.5 pr-2 text-left align-top font-medium text-task-text" scope="row">
                          {row.label}
                          <span className="block text-xs font-normal text-task-text-muted">{row.match === "same" ? "Same" : row.match === "different" ? "Different" : "Only one has it"}</span>
                        </th>
                        {(["a", "b"] as const).map((side) => (
                          <td className="py-1.5 pr-2 align-top break-words" key={side}>
                            {row.match === "different" ? (
                              <label className="flex cursor-pointer items-start gap-1.5">
                                <input aria-label={`Keep ${row.label}: ${row[side] ?? ""}`} checked={chosen(row) === side} className="mt-1" name={`merge-${row.key}`} onChange={() => setPick({ ...pick, [row.key]: side })} type="radio" />
                                <span>{row[side]}</span>
                              </label>
                            ) : <span className={cn(!row[side] && "text-task-text-muted")}>{row[side] ?? "—"}</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={onBack} variant="ghost">Choose another customer</Button>
            <Button onClick={() => setStep("check")}>Check the merge</Button>
          </div>
        </>
      ) : (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-task-text">Check before merging</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-task-text">
            <li><span className="font-semibold">{keep}</span> stays; <span className="font-semibold">{goes.client_code}</span> ({goes.name ?? "no name"}) is merged into it and still finds it.</li>
            <li>Moving across: {goes.phones.length} number{goes.phones.length === 1 ? "" : "s"}, {goes.names.length} name{goes.names.length === 1 ? "" : "s"}, {goes.interactions ?? 0} contact{goes.interactions === 1 ? "" : "s"}, {goes.purchases} purchase{goes.purchases === 1 ? "" : "s"}, sheets {goes.sheets.join(", ") || "none"}.</li>
            <li>{different.length === 0 ? "No field differs." : take.length === 0 ? `All ${different.length} differing fields keep the value of ${keep}.` : `Values taken from ${goes.client_code}: ${different.filter((row) => take.includes(row.key)).map((row) => row.label).join(", ")}.`}</li>
          </ul>
          <label className="block text-sm font-medium text-task-text" htmlFor="merge-reason">Why are they the same person? (optional)</label>
          <input className="field min-h-11" id="merge-reason" onChange={(event) => setReason(event.target.value)} placeholder="For example: confirmed on call, two numbers" value={reason} />
          {error ? <ErrorPanel message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={saving} onClick={() => setStep("compare")} variant="ghost">Back</Button>
            <Button disabled={saving} onClick={() => void merge()}>{saving ? "Merging…" : `Merge into ${keep}`}</Button>
          </div>
        </section>
      )}
    </div>
  );
}

function SideSummary({ side, suggested }: { side: CustomerMergeSide; suggested: boolean }) {
  return (
    <div className="min-w-0 text-sm">
      <p className="font-semibold text-task-text">{side.name ?? "No name"} <span className="text-xs font-normal tabular-nums text-task-text-muted">{side.client_code}</span></p>
      {suggested ? <p className="text-xs font-semibold text-gold-secondary">Older record (suggested)</p> : null}
      <p className="tabular-nums text-task-text">{side.phones.map((phone) => formatPhone(phone.phone)).join(", ") || "No number"}</p>
      <p className="text-xs text-task-text-muted">
        {side.segment ? customerTypeLabel(side.segment, side.probable_buyer) : "—"} · {side.interactions ?? 0} contacts · {side.purchases} purchases
        {side.first_seen_at ? ` · first seen ${formatDate(side.first_seen_at)}` : ""}
      </p>
      <p className="text-xs text-task-text-muted">
        {side.household_code ? `Family ${side.household_code}${side.family_others ? ` (${side.family_others} others)` : ""}` : "No family"}
        {side.referred_by ? ` · referred by ${side.referred_by}` : ""}{side.corrections ? ` · ${side.corrections} corrections` : ""}
      </p>
      {side.data_problems?.length ? <p className="text-xs font-semibold text-danger">Data problem</p> : null}
    </div>
  );
}

/** Customers merged into this one, with undo. */
export function CustomerMergesPanel({ clientCode, refresh, onChanged }: { clientCode: string; refresh: number; onChanged: () => void }) {
  const [items, setItems] = useState<CustomerMergeEntry[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadCustomerMerges(clientCode).then((value) => { if (current) setItems(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, attempt]);
  if (error && !items) return <Panel title="Merged into this customer"><ErrorPanel message={error} onRetry={() => { setError(null); setAttempt((value) => value + 1); }} /></Panel>;
  if (!items || items.length === 0) return null;
  const undo = async (item: CustomerMergeEntry) => {
    if (busy || !item.change) return;
    if (!window.confirm(`Undo the merge of ${item.merged_code}? It becomes a separate customer again.`)) return;
    setBusy(item.change); setError(null); setNote(null);
    try {
      const result = await undoCustomerMerge(item.change);
      if (result.conflicts?.length) setNote(`${result.conflicts.length} change${result.conflicts.length === 1 ? "" : "s"} made after the merge were kept as they are.`);
      onChanged();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  return (
    <Panel count={items.length} title={<span className="inline-flex items-center gap-1.5"><GitMerge aria-hidden className="h-4 w-4" />Merged into this customer</span>}>
      {error ? <div className="py-2"><ErrorPanel message={error} /></div> : null}
      {note ? <div className="py-2"><Notice>{note}</Notice></div> : null}
      <ul className="divide-y divide-task-border/70">
        {items.map((item) => (
          <li className="py-2 text-sm" key={`${item.merged_code}-${item.at}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold text-task-text">{item.merged_name ?? "No name"} <span className="text-xs font-normal tabular-nums text-task-text-muted">{item.merged_code}</span></span>
              <span className="text-xs text-task-text-muted">{item.by ?? "Automatic"} · {formatDateTime(item.at)}</span>
            </div>
            {item.undone_at ? <p className="text-xs text-task-text-muted">Undone on {formatDateTime(item.undone_at)}</p> : null}
            {item.can_undo ? (
              <Button className="mt-1 min-h-8 px-2 text-xs" disabled={busy !== null} onClick={() => void undo(item)} variant="ghost">
                <Undo2 aria-hidden className="h-3.5 w-3.5" />{busy === item.change ? "Undoing…" : "Undo merge"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
