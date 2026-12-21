import { useEffect, useState, type FormEvent } from "react";
import { FileUp, ListPlus, Plus, UserPlus } from "lucide-react";
import {
  CALL_LIST_PURPOSES, callListPurposeLabel, callOutcomeLabel, crmCustomerPath, parseCallListEntries,
  type CallList, type CallListAddResult, type CallListPurpose, type CallOptions,
} from "@jewelos/core";
import {
  addToCallList, assignCallListItems, linkInteractionForm, loadCallListItems, loadCallLists, loadCallOptions, saveCallList,
} from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, EmptyState, ErrorPanel, Pager, Panel, Pill, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { CallUploadDrawer } from "./CallUploadDrawer";

export { CallInsightsView } from "./CallInsightsView";

const PAGE = 50;

/** Calling lists: who calls which clients (managers make them; callers see the lists they are on). */
export function CallListsView({ navigate }: { navigate: (to: string) => void }) {
  const [show, setShow] = useState<"open" | "closed">("open");
  const [round, setRound] = useState(0);
  const lists = useServerRead(() => loadCallLists(show), [show, round]);
  const options = useServerRead(() => loadCallOptions(), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<CallList | "new" | null>(null);
  const [uploading, setUploading] = useState(false);
  const changed = () => setRound((value) => value + 1);
  const current = lists.data?.lists.find((list) => list.id === selected) ?? null;
  useEffect(() => { if (lists.data && selected && !current) setSelected(null); }, [lists.data, selected, current]);

  if (lists.error && !lists.data) return <ErrorPanel message={lists.error} onRetry={lists.reload} />;
  if (!lists.data) return <SkeletonRows label="Loading calling lists" rows={5} />;
  const canManage = lists.data.can_manage;
  const canUpload = !!options.data?.can_upload;
  return (
    <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        {options.data?.can_link_form ? <InteractionForm options={options.data} /> : null}
        <div className="flex items-center gap-2">
          <Segmented label="Lists shown" onChange={setShow} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} value={show} />
          <span className="ml-auto flex gap-1">
            {canUpload ? <Button className="min-h-11 sm:min-h-9" onClick={() => setUploading(true)} type="button" variant="secondary"><FileUp aria-hidden className="h-4 w-4" />Upload CSV</Button> : null}
            {canManage ? <Button className="min-h-11 sm:min-h-9" onClick={() => setEditing("new")} type="button"><Plus aria-hidden className="h-4 w-4" />New list</Button> : null}
          </span>
        </div>
        {!lists.data.lists.length ? <EmptyState title="No calling lists">{canManage || canUpload ? "Make a list, or upload a CSV of the clients to call." : "Lists you are given show here."}</EmptyState> : (
          <ul className="space-y-2">
            {lists.data.lists.map((list) => (
              <li key={list.id}>
                <button aria-pressed={selected === list.id} className={cn("w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold",
                  selected === list.id ? "border-gold bg-gold/5" : "border-task-border hover:border-task-text-muted")} onClick={() => setSelected(list.id)} type="button">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold text-task-text">{list.name}</span>
                    {list.status !== "active" ? <Pill tone="muted">{list.status === "paused" ? "Paused" : "Closed"}</Pill> : null}
                  </span>
                  <span className="mt-0.5 block text-xs text-task-text-muted">{callListPurposeLabel(list.purpose)} · {list.pending} to call · {list.done} done{list.mine_pending ? ` · ${list.mine_pending} mine` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="min-w-0">
        {current ? <ListDetail canManage={canManage} key={current.id} list={current} navigate={navigate} onChanged={changed} onEdit={() => setEditing(current)} options={options.data} />
          : <p className="hidden text-sm text-task-text-muted lg:block">Choose a list.</p>}
      </div>
      {uploading ? <CallUploadDrawer lists={show === "open" ? lists.data.lists : []} onClose={() => setUploading(false)} onDone={(id) => { setSelected(id); setShow("open"); changed(); }} options={options.data} /> : null}
      {editing ? <ListDrawer list={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setSelected(id); changed(); }} options={options.data} /> : null}
    </div>
  );
}

/**
 * The interaction form (migration 0595, "Link the interaction form"): the Forms Library form every call's after-call
 * sheet opens. A list's own form still comes first for its calls.
 */
function InteractionForm({ options }: { options: CallOptions }) {
  const [value, setValue] = useState(options.interaction_form?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const save = async (id: string) => {
    setValue(id); setBusy(true); setNote(null);
    try { await linkInteractionForm(id || null); setNote("Saved"); }
    catch (caught) { setNote(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <label className="block rounded-xl border border-task-border p-3" data-testid="calls-interaction-form"><span className="label">Interaction form</span>
      <select className="field" disabled={busy} onChange={(event) => void save(event.target.value)} value={value}>
        <option value="">None</option>
        {options.forms.map((form) => <option key={form.id} value={form.id}>{form.name}</option>)}
      </select>
      {note ? <span className="mt-1 block text-xs text-task-text-muted" role="status">{note}</span> : null}
    </label>
  );
}

function ListDetail({ list, canManage, options, navigate, onChanged, onEdit }: {
  list: CallList; canManage: boolean; options: CallOptions | null; navigate: (to: string) => void; onChanged: () => void; onEdit: () => void;
}) {
  const [status, setStatus] = useState<"all" | "pending" | "done" | "skipped">("pending");
  const [page, setPage] = useState(0);
  const [round, setRound] = useState(0);
  const items = useServerRead(() => loadCallListItems(list.id, status, page * PAGE, PAGE), [list.id, status, page, round]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [giveTo, setGiveTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const refresh = () => { setRound((value) => value + 1); setPicked(new Set()); onChanged(); };
  const change = async (what: { assignee: string } | { remove: true }) => {
    setError(null);
    try { await assignCallListItems(list.id, [...picked], what); refresh(); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  const toggle = (id: string) => setPicked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <Panel action={canManage ? (
      <div className="flex gap-1">
        <Button className="min-h-11 px-2 text-xs sm:min-h-9" onClick={() => setAdding(true)} type="button" variant="secondary"><UserPlus aria-hidden className="h-4 w-4" />Add clients</Button>
        <Button className="min-h-11 px-2 text-xs sm:min-h-9" onClick={onEdit} type="button" variant="ghost">Edit list</Button>
      </div>) : undefined} count={list.total} title={list.name}>
      <p className="mb-2 text-sm text-task-text-muted">
        {[callListPurposeLabel(list.purpose), list.form_name ? `Form: ${list.form_name}` : null, `${list.callers} caller${list.callers === 1 ? "" : "s"}`, list.created_by ? `Made by ${list.created_by} on ${formatDate(list.created_at)}` : null].filter(Boolean).join(" · ")}
      </p>
      {list.notes ? <p className="mb-2 whitespace-pre-wrap text-sm text-task-text">{list.notes}</p> : null}
      <Segmented label="Clients shown" onChange={(value) => { setStatus(value); setPage(0); setPicked(new Set()); }} options={[
        { value: "pending", label: "To call", count: list.pending }, { value: "done", label: "Done", count: list.done },
        { value: "skipped", label: "Skipped", count: list.skipped }, { value: "all", label: "All", count: list.total },
      ]} value={status} />
      {canManage && picked.size ? (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-task-border p-2">
          <span className="text-sm font-semibold text-task-text">{picked.size} chosen</span>
          <label className="block"><span className="label">Give to</span>
            <select className="field" onChange={(event) => setGiveTo(event.target.value)} value={giveTo}>
              <option value="">Choose a person</option>
              {(options?.staff ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          <Button className="min-h-11 sm:min-h-9" disabled={!giveTo} onClick={() => void change({ assignee: giveTo })} type="button" variant="secondary">Move</Button>
          <Button className="min-h-11 sm:min-h-9" onClick={() => void change({ remove: true })} type="button" variant="danger">Take off the list</Button>
        </div>
      ) : null}
      {error ? <div className="mt-2"><ErrorPanel message={error} /></div> : null}
      <div className="mt-2">
        {items.error && !items.data ? <ErrorPanel message={items.error} onRetry={items.reload} />
          : !items.data ? <SkeletonRows label="Loading the clients" rows={5} />
          : !items.data.rows.length ? <EmptyState title="Nobody here">{status === "pending" ? "Everyone on this list has been called." : "No clients in this view."}</EmptyState>
          : (
            <ul className="divide-y divide-task-border">
              {items.data.rows.map((item) => (
                <li className="flex items-center gap-2 py-2" key={item.id}>
                  {canManage ? <input aria-label={`Choose ${item.client.name ?? item.client.code}`} checked={picked.has(item.id)} className="h-4 w-4 shrink-0" onChange={() => toggle(item.id)} type="checkbox" /> : null}
                  <button className="min-w-0 flex-1 text-left" onClick={() => navigate(crmCustomerPath(item.client.code))} type="button">
                    <span className="block truncate font-semibold text-task-text hover:text-gold-secondary">{item.client.name ?? item.client.code}</span>
                    <span className="block truncate text-xs text-task-text-muted">
                      {[item.client.code, item.offer?.name, item.assigned_to_name, item.attempts ? `${item.attempts} tried, last ${callOutcomeLabel(item.last_outcome)}` : null,
                        item.next_attempt_at && item.status === "pending" ? `again ${formatDateTime(item.next_attempt_at)}` : null, item.skip_reason].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  {item.status !== "pending" ? <Pill tone={item.status === "done" ? "success" : "muted"}>{item.status === "done" ? "Done" : "Skipped"}</Pill> : null}
                </li>
              ))}
            </ul>
          )}
        {items.data && items.data.total > PAGE ? <Pager label="Clients" loading={items.loading} onPage={setPage} page={page} size={PAGE} total={items.data.total} /> : null}
      </div>
      {adding ? <AddClientsDrawer list={list} onClose={() => setAdding(false)} onDone={refresh} options={options} /> : null}
    </Panel>
  );
}

function ListDrawer({ list, options, onClose, onSaved }: { list: CallList | null; options: CallOptions | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(list?.name ?? "");
  const [purpose, setPurpose] = useState<CallListPurpose>(list?.purpose ?? "follow_up");
  const [form, setForm] = useState(list?.form_template_id ?? "");
  const [status, setStatus] = useState(list?.status ?? "active");
  const [notes, setNotes] = useState(list?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Give the list a name."); return; }
    setBusy(true); setError(null);
    try {
      const saved = await saveCallList({ id: list?.id ?? null, version: list?.version ?? null, name, purpose, formTemplateId: form || null, status, notes });
      onSaved(saved.id);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer footer={<><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy} form="call-list-form" type="submit">{busy ? "Saving…" : "Save list"}</Button></>}
      onClose={onClose} title={list ? "Edit calling list" : "New calling list"}>
      <form className="space-y-3" id="call-list-form" onSubmit={(event) => void submit(event)}>
        <label className="block"><span className="label">Name</span><input className="field" data-autofocus maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Bridal follow-ups, December" value={name} /></label>
        <label className="block"><span className="label">The calls are for</span>
          <select className="field" onChange={(event) => setPurpose(event.target.value as CallListPurpose)} value={purpose}>
            {CALL_LIST_PURPOSES.map((item) => <option key={item} value={item}>{callListPurposeLabel(item)}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Form after each call</span>
          <select className="field" onChange={(event) => setForm(event.target.value)} value={form}>
            <option value="">None</option>
            {(options?.forms ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {list ? (
          <label className="block"><span className="label">Status</span>
            <select className="field" onChange={(event) => setStatus(event.target.value as CallList["status"])} value={status}>
              <option value="active">Active</option><option value="paused">Paused</option><option value="closed">Closed</option>
            </select>
          </label>
        ) : null}
        <label className="block"><span className="label">Notes for callers</span><textarea className="field min-h-20" maxLength={500} onChange={(event) => setNotes(event.target.value)} value={notes} /></label>
        {error ? <ErrorPanel message={error} /> : null}
      </form>
    </Drawer>
  );
}

function AddClientsDrawer({ list, options, onClose, onDone }: { list: CallList; options: CallOptions | null; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [callers, setCallers] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CallListAddResult | null>(null);
  const entries = parseCallListEntries(text);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!entries.length) { setError("Paste Client IDs or mobile numbers, one per line."); return; }
    setBusy(true); setError(null);
    try { setResult(await addToCallList(list.id, entries, [...callers])); setText(""); onDone(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  const toggle = (id: string) => setCallers((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <Drawer description={list.name} footer={<><Button onClick={onClose} type="button" variant="ghost">Close</Button><Button disabled={busy || !entries.length} form="call-list-add" type="submit"><ListPlus aria-hidden className="h-4 w-4" />{busy ? "Adding…" : `Add ${entries.length || ""}`.trim()}</Button></>}
      onClose={onClose} title="Add clients">
      <form className="space-y-3" id="call-list-add" onSubmit={(event) => void submit(event)}>
        <label className="block"><span className="label">Client IDs or mobile numbers</span>
          <textarea className="field min-h-40 font-mono text-sm" data-autofocus onChange={(event) => setText(event.target.value)} placeholder={"MKC-100245\n98200 12345"} value={text} />
        </label>
        <fieldset>
          <legend className="label">Callers (shared in turn; nobody chosen: you)</legend>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-task-border p-2">
            {(options?.staff ?? []).map((person) => (
              <label className="flex min-h-11 items-center gap-2 text-sm text-task-text sm:min-h-8" key={person.id}>
                <input checked={callers.has(person.id)} className="h-4 w-4" onChange={() => toggle(person.id)} type="checkbox" />{person.name}
              </label>
            ))}
          </div>
        </fieldset>
        {result ? (
          <div className="rounded-lg border border-task-border p-3 text-sm text-task-text" role="status">
            <p className="font-semibold">{result.added} added</p>
            {result.already ? <p className="text-task-text-muted">{result.already} already on the list</p> : null}
            {result.do_not_call ? <p className="text-task-text-muted">{result.do_not_call} marked Do not call, left out</p> : null}
            {result.not_found.length ? <p className="text-task-text-muted">Not found: {result.not_found.join(", ")}</p> : null}
          </div>
        ) : null}
        {error ? <ErrorPanel message={error} /> : null}
      </form>
    </Drawer>
  );
}
