import { useEffect, useRef, useState, type ReactNode } from "react";
import { Undo2, Users } from "@/components/icons";
import {
  CUSTOMER_EVIDENCE_MISSING, CUSTOMER_FAMILY_RELATION_LABELS, CUSTOMER_RELATIONSHIP_EDIT_LABELS, customerEvidenceText, customerFamilyIdNote, formatPhone,
  type CustomerFamilyLinks, type CustomerMergeCandidate, type CustomerRelationEvidence, type CustomerRelationships,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { changeCustomerFamily, loadCustomerFamilyLinks, loadCustomerMergeCandidates, loadCustomerRelationships, setCustomerReferrer, undoCustomerRelationshipEdit, updateCustomerFamilyLink } from "./api";
import { FamilyPicker } from "./FamilyPicker";
import { Disclosure, ErrorPanel, Panel, Pill, SkeletonRows } from "./crmUi";
import { formatDate, formatDateTime } from "./format";

type Pending =
  | { kind: "family"; action: "add" | "remove" | "confirm"; code: string; name: string | null }
  | { kind: "referrer"; code: string | null; name: string | null };

/**
 * "Family and referrals" (migration 0547): who is in the family and how each is linked, with the
 * evidence; possible members; why a Family ID search can find others; who referred the customer and
 * whom they referred. People allowed to edit add, take out and confirm members, set or clear the
 * referrer, and undo; sheets read again do not change these decisions.
 */
export function CustomerRelationshipsPanel({ clientCode, refresh, onChanged, onOpenClient, extra }: {
  clientCode: string; refresh: number; onChanged: () => void; onOpenClient: (code: string) => void; extra?: ReactNode;
}) {
  const [data, setData] = useState<CustomerRelationships | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState<"family" | "referrer" | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    loadCustomerRelationships(clientCode).then((value) => { if (current) { setData(value); setError(null); } })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, reload]);

  if (!data) return <Panel title="Family and referrals">{error ? <ErrorPanel message={error} onRetry={() => setReload((value) => value + 1)} /> : <SkeletonRows rows={3} />}</Panel>;

  const done = () => { setPending(null); setReason(""); setFinding(null); setReload((value) => value + 1); onChanged(); };
  const run = async (task: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await task(); done(); } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const confirm = () => {
    if (!pending) return;
    const why = reason.trim() || null;
    void run(() => pending.kind === "family" ? changeCustomerFamily(clientCode, pending.action, pending.code, why) : setCustomerReferrer(clientCode, pending.code, why));
  };
  const pendingText = pending ? pending.kind === "family"
    ? `${pending.action === "add" ? "Add" : pending.action === "remove" ? "Take out of the family:" : "Confirm in the family:"} ${pending.name ?? pending.code}${pending.action === "add" ? " to this family" : ""}?`
    : pending.code ? `Set ${pending.name ?? pending.code} as the referrer?` : "Clear the referrer?" : "";
  const { counts } = data;
  const notes = data.family_ids.map(customerFamilyIdNote).filter((note): note is string => Boolean(note));
  const current = data.referred_by.find((link) => link.current);

  return (
    <Panel count={counts.total || undefined} title={<span className="inline-flex items-center gap-1.5"><Users aria-hidden className="h-4 w-4" />Family and referrals</span>}>
      {error ? <div className="py-2"><ErrorPanel message={error} /></div> : null}
      {pending ? (
        <div className="my-2 space-y-2 rounded-lg border border-gold/50 bg-gold/5 p-3 text-sm">
          <p className="font-medium text-task-text">{pendingText}</p>
          <label className="block text-xs text-task-text-muted" htmlFor="relationship-reason">Why (optional)</label>
          <input className="field min-h-10" id="relationship-reason" onChange={(event) => setReason(event.target.value)} value={reason} />
          <div className="flex justify-end gap-2">
            <Button disabled={busy} onClick={() => { setPending(null); setReason(""); }} variant="ghost">Cancel</Button>
            <Button disabled={busy} onClick={confirm}>{busy ? "Saving…" : "Confirm"}</Button>
          </div>
        </div>
      ) : null}

      <section className="py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-task-text">Family {data.household_code ? <span className="font-normal tabular-nums text-task-text-muted">{data.household_code}</span> : null}</h3>
          {data.can_edit ? <Button className="min-h-8 px-2 text-xs" onClick={() => setFinding(finding === "family" ? null : "family")} variant="ghost">Add a family member</Button> : null}
        </div>
        <p className="text-xs text-task-text-muted">
          {counts.total} in the family ({counts.others} other{counts.others === 1 ? "" : "s"}): {counts.confirmed} confirmed by a person, {counts.imported} imported from sheets{counts.possible ? `; ${counts.possible} possible` : ""}.
          {counts.archived_hidden ? ` ${counts.archived_hidden} archived member${counts.archived_hidden === 1 ? " is" : "s are"} not shown.` : ""}
        </p>
        {finding === "family" ? <CustomerFinder clientCode={clientCode} label="Find a customer to add" onPick={(item) => setPending({ kind: "family", action: "add", code: item.client_code, name: item.name })} /> : null}
        <ul className="mt-1 divide-y divide-task-border/60">
          {data.members.filter((member) => !member.self).map((member) => (
            <li className="py-2 text-sm" key={member.client_code}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onOpenClient(member.client_code)} type="button">{member.name ?? "Unnamed"}</button>
                <span className="text-xs tabular-nums text-task-text-muted">{member.client_code}</span>
                {member.phone ? <span className="text-xs tabular-nums text-task-text">{formatPhone(member.phone)}</span> : null}
                <Pill tone={member.status === "confirmed" ? "success" : "muted"}>{member.status === "confirmed" ? "Confirmed" : "Imported"}</Pill>
                {member.main ? <Pill tone="gold">Main</Pill> : null}
              </div>
              <EvidenceList items={member.evidence} />
              {data.can_edit ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {member.status !== "confirmed" ? <Button className="min-h-8 px-2 text-xs" onClick={() => setPending({ kind: "family", action: "confirm", code: member.client_code, name: member.name })} variant="ghost">Confirm in family</Button> : null}
                  <Button className="min-h-8 px-2 text-xs" onClick={() => setPending({ kind: "family", action: "remove", code: member.client_code, name: member.name })} variant="ghost">Take out of the family</Button>
                </div>
              ) : null}
            </li>
          ))}
          {counts.others === 0 ? <li className="py-2 text-sm text-task-text-muted">No other family members.</li> : null}
        </ul>
        {data.possible.length ? (
          <Disclosure count={data.possible.length} title="Possible family members">
            <ul className="divide-y divide-task-border/60">
              {data.possible.map((item) => (
                <li className="py-2 text-sm" key={item.client_code}>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onOpenClient(item.client_code)} type="button">{item.name ?? "Unnamed"}</button>
                    <span className="text-xs tabular-nums text-task-text-muted">{item.client_code}</span>
                    {item.household_code ? <span className="text-xs text-task-text-muted">in {item.household_code}{item.family_size > 1 ? ` (${item.family_size} members)` : ""}</span> : null}
                  </div>
                  <EvidenceList items={item.why} />
                  {data.can_edit ? <Button className="mt-1 min-h-8 px-2 text-xs" onClick={() => setPending({ kind: "family", action: "add", code: item.client_code, name: item.name })} variant="ghost">Add to this family</Button> : null}
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        {notes.length ? <div className="mt-2"><Notice>{notes.join(" ")} The page shows only the customers in this family.</Notice></div> : null}
      </section>
      <FamilyLinks clientCode={clientCode} onOpenClient={onOpenClient} refresh={refresh + reload} />

      <section className="border-t border-task-border/70 py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-task-text">Referred by</h3>
          {data.can_edit ? (
            <span className="flex gap-1">
              <Button className="min-h-8 px-2 text-xs" onClick={() => setFinding(finding === "referrer" ? null : "referrer")} variant="ghost">{current ? "Change referrer" : "Set referrer"}</Button>
              {current ? <Button className="min-h-8 px-2 text-xs" onClick={() => setPending({ kind: "referrer", code: null, name: null })} variant="ghost">Clear</Button> : null}
            </span>
          ) : null}
        </div>
        {finding === "referrer" ? <CustomerFinder clientCode={clientCode} label="Find the referrer" onPick={(item) => setPending({ kind: "referrer", code: item.client_code, name: item.name })} /> : null}
        <ReferralList empty="No referrer recorded." items={data.referred_by} onOpenClient={onOpenClient} />
      </section>
      <section className="border-t border-task-border/70 py-2">
        <h3 className="text-sm font-semibold text-task-text">Referred by this customer {data.referred.length ? <span className="font-normal text-task-text-muted">({data.referred.length})</span> : null}</h3>
        <ReferralList empty="Nobody referred by this customer is recorded." items={data.referred} onOpenClient={onOpenClient} />
      </section>
      {extra}
      {data.history.length ? (
        <Disclosure count={data.history.length} title="Family and referral changes">
          <ul className="divide-y divide-task-border/60">
            {data.history.map((item) => (
              <li className="py-2 text-sm" key={item.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-medium text-task-text">{CUSTOMER_RELATIONSHIP_EDIT_LABELS[item.kind]}: {item.kind.startsWith("referrer") ? item.other_code ?? "" : item.member_code ?? ""}</span>
                  <span className="text-xs text-task-text-muted">{item.by ?? "Someone"} · {formatDateTime(item.at)}</span>
                </div>
                {item.reason ? <p className="text-xs text-task-text-muted">Why: {item.reason}</p> : null}
                {item.undone_at ? <p className="text-xs text-task-text-muted">Undone on {formatDateTime(item.undone_at)}</p> : null}
                {item.can_undo ? (
                  <Button className="mt-1 min-h-8 px-2 text-xs" disabled={busy} onClick={() => void run(() => undoCustomerRelationshipEdit(item.id))} variant="ghost">
                    <Undo2 aria-hidden className="h-3.5 w-3.5" />Undo
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </Panel>
  );
}

function EvidenceList({ items }: { items: readonly CustomerRelationEvidence[] }) {
  if (!items.length) return <p className="mt-0.5 text-xs text-task-text-muted">{CUSTOMER_EVIDENCE_MISSING}</p>;
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs text-task-text-muted">
      {items.map((item, index) => (
        <li key={index}>{customerEvidenceText(item)}{item.at ? ` · ${formatDate(item.at)}` : ""}{item.reason ? ` · Why: ${item.reason}` : ""}</li>
      ))}
    </ul>
  );
}

function ReferralList({ items, empty, onOpenClient }: { items: CustomerRelationships["referred"]; empty: string; onOpenClient: (code: string) => void }) {
  if (!items.length) return <p className="py-1 text-sm text-task-text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-task-border/60">
      {items.map((item, index) => (
        <li className="py-2 text-sm" key={item.client_code ?? `name-${index}`}>
          <div className="flex flex-wrap items-center gap-x-2">
            {item.client_code
              ? <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onOpenClient(item.client_code as string)} type="button">{item.name ?? "Unnamed"}</button>
              : <span className="font-semibold text-task-text">{item.name ?? "Unnamed"}</span>}
            {item.client_code ? <span className="text-xs tabular-nums text-task-text-muted">{item.client_code}</span> : <span className="text-xs text-task-text-muted">not linked to a customer</span>}
            {item.current === false ? <Pill tone="muted">Not the referrer on record</Pill> : null}
          </div>
          <EvidenceList items={item.evidence} />
        </li>
      ))}
    </ul>
  );
}

function CustomerFinder({ clientCode, label, onPick }: { clientCode: string; label: string; onPick: (item: CustomerMergeCandidate) => void }) {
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
    <div className="my-2 space-y-1">
      <label className="block text-xs font-medium text-task-text" htmlFor={`finder-${label}`}>{label}</label>
      <input autoFocus className="field min-h-10" id={`finder-${label}`} onChange={(event) => setQ(event.target.value)} placeholder="Name, number, client, family or referral ID" value={q} />
      {error ? <ErrorPanel message={error} /> : null}
      {list && list.length === 0 ? <p className="text-xs text-task-text-muted">No customer of this franchise matches.</p> : null}
      {list?.length ? (
        <ul className="max-h-64 divide-y divide-task-border/60 overflow-auto rounded-lg border border-task-border">
          {list.map((item) => (
            <li key={item.client_code}>
              <button className="flex min-h-10 w-full flex-wrap items-baseline gap-x-2 px-2 py-1.5 text-left text-sm hover:bg-gold/5" onClick={() => onPick(item)} type="button">
                <span className="font-semibold text-task-text">{item.name ?? "No name"}</span>
                <span className="text-xs tabular-nums text-task-text-muted">{item.client_code}</span>
                {item.phone ? <span className="text-xs tabular-nums">{formatPhone(item.phone)}</span> : null}
                {item.same_family ? <span className="text-xs font-semibold text-gold-secondary">Same family</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * "Relations decided in Review duplicates" (migration 0571): each family member decided there, with the
 * relation ("Seema Mehta: Wife") or "Relation not known", and "Not sure" when it was a guess. People who
 * review duplicates or edit family set the relation once known, or take the link back.
 */
function FamilyLinks({ clientCode, refresh, onOpenClient }: { clientCode: string; refresh: number; onOpenClient: (code: string) => void }) {
  const [data, setData] = useState<CustomerFamilyLinks | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    loadCustomerFamilyLinks(clientCode).then((value) => { if (current) { setData(value); setError(null); } })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, reload]);
  if (error) return <div className="border-t border-task-border/70 py-2"><ErrorPanel message={error} onRetry={() => setReload((value) => value + 1)} /></div>;
  if (!data || !data.links.length) return null;
  const save = async (id: string, details: Parameters<typeof updateCustomerFamilyLink>[1]) => {
    setBusy(true); setError(null);
    try { await updateCustomerFamilyLink(id, details); setEditing(null); setReload((value) => value + 1); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  return (
    <section className="border-t border-task-border/70 py-2">
      <h3 className="text-sm font-semibold text-task-text">Relations decided in Review duplicates <span className="font-normal text-task-text-muted">({data.links.length})</span></h3>
      <ul className="mt-1 divide-y divide-task-border/60">
        {data.links.map((link) => {
          const name = link.other_name ?? link.other_code ?? "Unnamed";
          const relation = link.relation === "unknown" ? "Relation not known" : CUSTOMER_FAMILY_RELATION_LABELS[link.relation];
          // The relation is stored one way; on the other person's page it reads "this customer is their …".
          const reads = link.relation === "unknown" ? relation : link.of_this ? relation : `This customer is their ${relation.toLowerCase()}`;
          return (
            <li className="py-2 text-sm" key={link.id}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {link.other_code ? (
                  <button className="font-semibold text-gold-secondary hover:underline" onClick={() => onOpenClient(link.other_code!)} type="button">{name}</button>
                ) : <span className="font-semibold text-task-text">{name}</span>}
                <span className="text-task-text">{reads}</span>
                {link.sure === false ? <Pill tone="warning">Not sure</Pill> : null}
                {link.on_this_number ? <Pill tone="muted">On this customer's number</Pill> : null}
                <span className="flex-1" />
                {data.can_edit && editing !== link.id ? (
                  <Button className="min-h-8 px-2 text-xs" onClick={() => setEditing(link.id)} variant="ghost">{link.relation === "unknown" ? "Set relation" : "Change"}</Button>
                ) : null}
              </div>
              <p className="text-xs text-task-text-muted">{link.made_by ?? "Someone"}, {formatDate(link.edited_at ?? link.made_at)}</p>
              {editing === link.id ? (
                <div className="mt-2 space-y-2">
                  <FamilyPicker busy={busy} initial={{ relation: link.relation, sure: link.sure ?? true }} of={link.of_this ? "this customer" : name}
                    onCancel={() => setEditing(null)} onSave={(details) => void save(link.id, details)} other={link.of_this ? name : "This customer"} saveLabel="Save relation" />
                  <Button className="min-h-8 px-2 text-xs" disabled={busy} onClick={() => void save(link.id, null)} variant="ghost">Not family: take this link back</Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
