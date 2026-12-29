import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, Trash2 } from "@/components/icons";
import { CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_STAGE_LABELS, customerTypeLabel, type CustomerEditField } from "@jewelos/core";
import { Button } from "@/components/ui";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { EditSpot, useClientEditing } from "@/features/crmV2/clientEdit";
import type { EditTarget } from "@/features/crmV2/clientEditModel";
import { loadCustomerProfileRead, type CustomerClientPage } from "./api";
import { Drawer, EmptyState, ErrorPanel, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";

/**
 * Every detail of one client in a panel at the side, opened from the list or from the client's page (owner 2026-12-29).
 * Each row opens the same small panel as on the client's page, so checks, history and undo are the same.
 */
export function ClientQuickEdit({ code, name, onClose, onChanged, onOpen, onDelete }: Readonly<{
  code: string; name: string; onClose: () => void; /** After a save, once the panel closes. */ onChanged: () => void; onOpen?: () => void; onDelete?: (() => void) | undefined;
}>) {
  const read = useServerRead<CustomerClientPage | null>(async () => {
    const page = await loadCustomerProfileRead(code);
    return "merged_into" in page ? null : page.record;
  }, [code]);
  const record = read.data ?? null;
  const saved = useRef(false);
  const editing = useClientEditing({ code, record, inside: true, onChanged: () => { saved.current = true; read.reload(); } });
  const close = () => { onClose(); if (saved.current) onChanged(); };
  // Open for editing at once; "Done" closes the panel.
  const started = useRef(false);
  useEffect(() => { if (record && !started.current) { started.current = true; editing.start(); } });
  const was = useRef(false);
  useEffect(() => { if (was.current && !editing.active) close(); was.current = editing.active; });
  const [find, setFind] = useState("");
  const form = editing.form;
  const groups = useMemo(() => {
    const wanted = find.trim().toLowerCase();
    const cards = new Map<string, CustomerEditField[]>();
    for (const field of form?.fields ?? []) {
      if (field.key === "client_category" || (wanted && !`${field.label} ${field.card} ${field.value ?? ""}`.toLowerCase().includes(wanted))) continue;
      cards.set(field.card, [...cards.get(field.card) ?? [], field]);
    }
    // What is known comes first in each group.
    return [...cards].map(([card, fields]) => [card, fields.sort((a, b) => Number(!a.value) - Number(!b.value))] as const);
  }, [form, find]);
  const main: readonly (readonly [string, ReactNode, EditTarget])[] = form ? [
    ["Name", form.name, { kind: "name" }],
    ["Numbers", form.phones.map((item) => formatPhone(item.phone)).join(", "), { kind: "phones" }],
    ["Client or lead", customerTypeLabel(form.segment, form.probable_buyer), { kind: "segment" }],
    ["Status", form.problems?.length ? form.problems.map((key) => CUSTOMER_DATA_PROBLEM_LABELS[key]).join(", ") : "Correct", { kind: "status" }],
    ["Stage", form.stage ? CUSTOMER_STAGE_LABELS[form.stage] : null, { kind: "stage" }],
    ["Ticket size", form.fields.find((field) => field.key === "client_category")?.value ?? null, { kind: "field", key: "client_category" }],
  ] : [];
  return editing.provide(
    <Drawer description={`${code} · Press a detail to change it.`} footer={<>
      {onDelete ? <Button className="mr-auto text-danger" onClick={() => { close(); onDelete(); }} variant="ghost"><Trash2 aria-hidden className="h-4 w-4" />Delete</Button> : null}
      {onOpen ? <Button onClick={() => { close(); onOpen(); }} variant="secondary">Open full profile</Button> : null}
      {editing.node}
    </>} onClose={close} title={name} width="lg">
      {read.error && !record ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : read.data === null && !read.loading ? <EmptyState title="This client was joined with another.">Close this and search for the number.</EmptyState>
        : !form ? <SkeletonRows label="Loading the details" rows={8} /> : <>
          <Rows rows={main} />
          <label className="relative mt-5 block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
            <input aria-label="Find a detail" className="field pl-9" onChange={(event) => setFind(event.target.value)} placeholder="Find a detail, such as birthday or address" type="search" value={find} /></label>
          {groups.map(([card, fields]) => <section aria-label={card} className="mt-5" key={card}>
            <h3 className="mb-1 text-base font-extrabold tracking-[-0.02em]">{card}</h3>
            <Rows rows={fields.map((field) => [field.label, shown(field), { kind: "field", key: field.key }] as const)} />
          </section>)}
          {groups.length ? null : <p className="mt-4 text-sm text-task-text-muted">No detail has that name.</p>}
        </>}
    </Drawer>,
  );
}

const shown = (field: CustomerEditField): string | null => field.value && field.type === "date" && /^\d{4}-/.test(field.value) ? formatDate(field.value) : field.value;

function Rows({ rows }: Readonly<{ rows: readonly (readonly [string, ReactNode, EditTarget])[] }>) {
  return <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">{rows.map(([label, value, target]) => (
    <div className="relative min-h-11 min-w-0 px-1 py-0.5" key={label}>
      <EditSpot label={label} target={target} />
      <dt className="text-[13px] text-task-text-muted">{label}</dt>
      <dd className="line-clamp-2 break-words text-[15px] font-semibold text-task-text">{value || <span className="font-normal text-task-text-muted">Add</span>}</dd>
    </div>
  ))}</dl>;
}
