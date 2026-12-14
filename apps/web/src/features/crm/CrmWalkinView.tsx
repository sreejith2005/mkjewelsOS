import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { useVerifyStatuses } from "@/features/customers/useVerifyStatuses";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  CRM_AVAILABILITY_PATH, CRM_WALKIN_PATH, crmWalkinVisitPath, crmCustomerPath, hasPermission, type FormTemplateDefinition,
} from "@jewelos/core";
import { CRM_WALKIN_TARGETS, checkCrmFormBinding, crmLinkedQuestions, crmTargetCandidates, suggestCrmFieldMap } from "@jewelos/core/crmForms";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { CrmPageHeader, Drawer, EmptyState, Pager, Panel, Pill, Segmented } from "@/features/customers/crmUi";
import {
  CRM_PAGE_SIZE, cancelCrmWalkin, loadCrmAvailability, loadCrmQueue, loadFormVersion, loadPublishedForms, reassignCrmWalkin, registerCrmWalkin,
  requestKey, saveCrmAvailability, saveCrmBranchPool, saveCrmFormBinding, saveCrmSettings,
  type CrmQueueEntry, type CrmQueueFilters, type CrmRegisterResult, type CrmWorkspaceInfo,
} from "./api";
import { AppLink, ReadState, formatPhone, indiaToday, resetCrmWorkspaceCache, useCrmWorkspace, useServerRead } from "./CrmShared";

type WalkinTab = "walkins" | "availability" | "setup";

/**
 * Client walk-in (owner brief 2026-12-07): register a client at the door, the
 * day's queue, who is on duty, and (Super Admin) which Forms Library form CRM
 * fills. Every action is an audited RPC of migration 0513.
 */
export function CrmWalkinView({ view, search, navigate }: { view: "register" | "queue" | "availability"; search: string; navigate: (to: string) => void }) {
  const auth = useOptionalAuth();
  const canManageForms = !!auth?.access && hasPermission(auth.access, "crm.manage_forms");
  const workspace = useCrmWorkspace();
  const [setupOpen, setSetupOpen] = useState(false);
  // Register and the day's queue are one page (owner 2026-12-07); /crm/walk-in/queue opens it too.
  const tab: WalkinTab = setupOpen ? "setup" : view === "availability" ? "availability" : "walkins";
  const tabs = [
    { value: "walkins" as const, label: "Walk-ins" },
    { value: "availability" as const, label: "CRM on duty" },
    ...(canManageForms ? [{ value: "setup" as const, label: "Form setup" }] : []),
  ];
  const open = (next: WalkinTab) => {
    if (next === "setup") { setSetupOpen(true); return; }
    setSetupOpen(false);
    navigate(next === "walkins" ? CRM_WALKIN_PATH : CRM_AVAILABILITY_PATH);
  };
  const info = workspace.info;
  return (
    <div>
      <CrmPageHeader title="Client walk-in" meta={info ? `Today ${formatDate(info.today)}` : undefined} />
      <Segmented className="mb-4" label="Walk-in views" onChange={open} options={tabs} value={tab} />
      <ReadState error={workspace.error} hasData={!!info} label="Loading" loading={!info && !workspace.error} onRetry={workspace.reload}>
        {info ? (
          tab === "walkins" ? <WalkinsPage info={info} navigate={navigate} search={search} />
            : tab === "availability" ? <AvailabilityPanel info={info} />
            : <FormSetupPanel info={info} onSaved={workspace.reload} />
        ) : null}
      </ReadState>
    </div>
  );
}

function defaultBranch(info: CrmWorkspaceInfo): string {
  return info.register_branches.find((item) => item.id === info.home_branch_id)?.id ?? info.register_branches[0]?.id ?? "";
}

/** The register form on the left and the day's queue on the right (stacked on a phone). */
function WalkinsPage({ info, search, navigate }: { info: CrmWorkspaceInfo; search: string; navigate: (to: string) => void }) {
  const [registered, setRegistered] = useState(0);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <RegisterPanel info={info} navigate={navigate} onRegistered={() => setRegistered((count) => count + 1)} search={search} />
      <section aria-label="Today's walk-ins" className="min-w-0">
        <h2 className="mb-2 text-base font-semibold text-task-text">Walk-in queue</h2>
        <QueuePanel info={info} navigate={navigate} refresh={registered} />
      </section>
    </div>
  );
}

function RegisterPanel({ info, search, navigate, onRegistered }: { info: CrmWorkspaceInfo; search: string; navigate: (to: string) => void; onRegistered: () => void }) {
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const [branch, setBranch] = useState(() => {
    const wanted = params.get("branch");
    return info.register_branches.some((item) => item.id === wanted) ? wanted! : defaultBranch(info);
  });
  const [name, setName] = useState(() => params.get("name") ?? "");
  const [phone, setPhone] = useState(() => params.get("phone") ?? "");
  const origin = params.get("origin");
  const [key, setKey] = useState(requestKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Extract<CrmRegisterResult, { result: "needs_confirmation" | "confirmation_expired" }> | null>(null);
  const [done, setDone] = useState<CrmQueueEntry | null>(null);

  if (!info.register_branches.length) {
    return <EmptyState title="You cannot register walk-ins">No store is in your work area. Ask an admin to check your store or location access.</EmptyState>;
  }

  const send = async (confirmationKey: string | null) => {
    setBusy(true); setError(null);
    try {
      const result = await registerCrmWalkin({
        branch_id: branch, client_name: name.trim(), phone: phone.trim(), idempotency_key: confirmationKey ? requestKey() : key,
        confirmation_key: confirmationKey, origin_interaction_id: origin,
      });
      if (result.result === "registered") {
        setDone(result.entry); setPending(null); setName(""); setPhone(""); setKey(requestKey()); onRegistered();
        toast.success(`${result.entry.client_name} registered${result.entry.assigned_name ? ` for ${result.entry.assigned_name}` : ""}.`);
      } else {
        setPending(result);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Enter the client's name."); return; }
    if (phone.replace(/\D/g, "").length < 10) { setError("Enter the client's mobile number."); return; }
    void send(null);
  };

  return (
    <div className="space-y-4">
      <form className="space-y-3" noValidate onSubmit={submit}>
        {info.register_branches.length > 1 ? (
          <label className="block"><span className="label">Store</span>
            <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              {info.register_branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        ) : <p className="text-sm text-task-text-muted">Store: <span className="font-semibold text-task-text">{info.register_branches[0]?.name}</span></p>}
        <label className="block"><span className="label">Client name</span>
          <input autoComplete="off" className="field" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
        </label>
        <label className="block"><span className="label">Mobile</span>
          <input autoComplete="off" className="field" inputMode="tel" maxLength={20} onChange={(event) => setPhone(event.target.value)} placeholder="98200 12345" type="tel" value={phone} />
        </label>
        {origin ? <Notice>This visit is linked to the earlier Purchase Shifted visit.</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button className="min-h-11 w-full" disabled={busy} type="submit">{busy ? "Registering…" : "Register walk-in"}</Button>
        <p className="text-xs text-task-text-muted">The next CRM on duty at the store is given the client. With nobody on duty the entry waits as Unassigned.</p>
      </form>

      <div aria-live="polite" className="space-y-4">
        {pending ? (
          <Panel title="Already registered today">
            <p className="mb-2 text-sm text-task-text">
              {pending.result === "confirmation_expired" ? "The confirmation timed out. Check again: " : ""}
              This number was registered today. Register it again only for a separate visit.
            </p>
            <ul className="mb-3 divide-y divide-task-border text-sm">
              {pending.entries.map((item) => (
                <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={item.id}>
                  <span><span className="font-semibold">{item.client_name}</span> · {item.branch}</span>
                  <span className="text-task-text-muted">{item.assigned_name ?? "Unassigned"} · {formatDateTime(item.registered_at)} · {item.status}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-10" disabled={busy || !pending.confirmation_key} onClick={() => void send(pending.confirmation_key)}>Register a separate visit</Button>
              <Button className="min-h-10" disabled={busy} onClick={() => setPending(null)} variant="secondary">Do not register</Button>
            </div>
          </Panel>
        ) : null}
        {done ? (
          <div className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-sm">
            <p className="font-semibold text-task-text">Registered {done.client_name} · {formatPhone(done.phone)}</p>
            <p className="mt-0.5 text-task-text-muted">
              {done.assigned_name ? `Given to ${done.assigned_name}` : "Unassigned: a manager gives it to a CRM from the queue."}
              {done.is_existing_client && done.client_code ? <> · Known client <AppLink href={crmCustomerPath(done.client_code)} navigate={navigate}>{done.client_code}</AppLink></> : " · New client"}
            </p>
            <Button className="mt-2 min-h-10" onClick={() => navigate(crmWalkinVisitPath(done.id))}>Open the visit form</Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

const STATUS_TONE = { pending: "warning", completed: "success", cancelled: "muted" } as const;

/** The day's walk-ins. CRM V2 opens an entry's visit form inside CRM V2 (visitPath). */
export function QueuePanel({ info, navigate, refresh, visitPath = crmWalkinVisitPath }: {
  info: CrmWorkspaceInfo; navigate: (to: string) => void; refresh: number; visitPath?: (queueId: string) => string;
}) {
  const auth = useOptionalAuth();
  const canManage = !!auth?.access && hasPermission(auth.access, "crm.manage_queue");
  const [scope, setScope] = useState<CrmQueueFilters["scope"]>(canManage ? "all" : "mine");
  const [status, setStatus] = useState<CrmQueueFilters["status"]>("pending");
  const [branch, setBranch] = useState("");
  const [day, setDay] = useState(info.today);
  const [page, setPage] = useState(0);
  const [acting, setActing] = useState<CrmQueueEntry | null>(null);
  const filters: CrmQueueFilters = { scope, status, branch_id: branch || null, day };
  const read = useServerRead(() => loadCrmQueue(filters, page), [scope, status, branch, day, page, refresh]);
  const verified = useVerifyStatuses(read.data?.rows.map((entry) => entry.client_code) ?? []);
  useEffect(() => { setPage(0); }, [scope, status, branch, day]);
  const counts = read.data?.counts;
  return (
    <div>
      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <Segmented label="Whose entries" onChange={setScope} options={[{ value: "mine", label: "Mine" }, { value: "all", label: "All I can see" }]} value={scope} />
        <label className="block"><span className="sr-only">Status</span>
          <select aria-label="Status" className="field" onChange={(event) => setStatus(event.target.value as CrmQueueFilters["status"])} value={status}>
            <option value="pending">Waiting{counts ? ` (${counts.pending})` : ""}</option>
            <option value="completed">Completed{counts ? ` (${counts.completed})` : ""}</option>
            <option value="cancelled">Cancelled{counts ? ` (${counts.cancelled})` : ""}</option>
            <option value="all">All</option>
          </select>
        </label>
        <label className="block"><span className="sr-only">Store</span>
          <select aria-label="Store" className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
            <option value="">All my stores</option>
            {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="sr-only">Day</span>
          <input aria-label="Day" className="field" max={info.today} onChange={(event) => setDay(event.target.value || info.today)} type="date" value={day} />
        </label>
      </div>
      {counts && counts.unassigned > 0 ? <div className="mb-3"><Notice tone="task">{counts.unassigned} waiting {counts.unassigned === 1 ? "entry has" : "entries have"} no CRM yet.</Notice></div> : null}
      <ReadState error={read.error} hasData={!!read.data} label="Loading the queue" loading={read.loading} onRetry={read.reload}>
        {read.data && read.data.rows.length ? (
          <ul className="divide-y divide-task-border">
            {read.data.rows.map((entry) => (
              <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm" key={entry.id}>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-semibold text-task-text">{entry.client_name}</span>
                    {entry.client_code ? <VerificationBadge status={verified[entry.client_code]} /> : null}
                    <Pill tone={STATUS_TONE[entry.status]}>{entry.status === "pending" ? (entry.has_draft ? "Draft saved" : "Waiting") : entry.status === "completed" ? "Completed" : "Cancelled"}</Pill>
                    {entry.is_existing_client ? null : <Pill tone="gold">New</Pill>}
                  </span>
                  <span className="block truncate text-xs text-task-text-muted">
                    {[formatPhone(entry.phone), entry.client_code, entry.branch, formatTime(entry.registered_at), entry.assigned_name ?? "Unassigned"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {entry.status !== "cancelled" ? <Button className="min-h-9" onClick={() => navigate(visitPath(entry.id))} variant={entry.status === "pending" ? "primary" : "secondary"}>{entry.status === "pending" ? (entry.has_draft ? "Continue" : "Open") : "View"}</Button> : null}
                  {read.data?.can_manage && entry.status === "pending" ? <Button className="min-h-9" onClick={() => setActing(entry)} variant="secondary">Manage</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No entries">Nothing matches these choices.</EmptyState>}
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
      {acting ? <ManageEntry entry={acting} info={info} onClose={() => setActing(null)} onDone={() => { setActing(null); read.reload(); }} /> : null}
    </div>
  );
}

function ManageEntry({ entry, info, onClose, onDone }: { entry: CrmQueueEntry; info: CrmWorkspaceInfo; onClose: () => void; onDone: () => void }) {
  const staff = useMemo(() => info.staff.filter((person) => person.branch_id === entry.branch_id || person.id === entry.assigned_user_id), [info.staff, entry]);
  const [assignee, setAssignee] = useState(entry.assigned_user_id ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null);
    try { await action(); toast.success(done); onDone(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <Drawer description={`${entry.client_name} · ${entry.branch}`} onClose={onClose} title={`Manage ${entry.client_name}`}>
      <div className="space-y-5">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <section className="space-y-2">
          <label className="block"><span className="label">Give to</span>
            <select className="field" onChange={(event) => setAssignee(event.target.value)} value={assignee}>
              <option value="">Unassigned</option>
              {staff.map((person) => <option key={person.id} value={person.id}>{person.name}{person.department ? ` · ${person.department}` : ""}</option>)}
            </select>
          </label>
          <Button className="min-h-10" disabled={busy || assignee === (entry.assigned_user_id ?? "")} onClick={() => void run(() => reassignCrmWalkin(entry.id, assignee || null), "Entry reassigned.")}>Save</Button>
        </section>
        <section className="space-y-2 border-t border-task-border pt-4">
          <label className="block"><span className="label">Reason to cancel</span>
            <input className="field" maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="For example: registered twice by mistake" value={reason} />
          </label>
          <Button className="min-h-10" disabled={busy || !reason.trim()} onClick={() => void run(() => cancelCrmWalkin(entry.id, reason.trim()), "Entry cancelled.")} variant="danger">Cancel entry</Button>
        </section>
      </div>
    </Drawer>
  );
}

function AvailabilityPanel({ info }: { info: CrmWorkspaceInfo }) {
  const [branch, setBranch] = useState(() => info.branches.find((item) => item.id === info.home_branch_id)?.id ?? info.branches[0]?.id ?? "");
  const read = useServerRead(() => branch ? loadCrmAvailability(branch) : Promise.resolve(null), [branch]);
  const data = read.data;
  const [duty, setDuty] = useState<ReadonlySet<string>>(new Set());
  const [pool, setPool] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setDuty(new Set(data.on_duty.map((item) => item.id)));
    setPool(new Set(data.pool.map((item) => item.id)));
  }, [data]);
  if (!info.branches.length) return <EmptyState title="No store">No store is in your work area.</EmptyState>;
  const toggle = (set: ReadonlySet<string>, id: string) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };
  const save = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null);
    try { await action(); toast.success(done); read.reload(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <label className="block max-w-sm"><span className="label">Store</span>
        <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
          {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <ReadState error={read.error} hasData={!!data} label="Loading who is on duty" loading={read.loading} onRetry={read.reload}>
        {data ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel count={duty.size} title={`On duty ${formatDate(data.day)}`}>
              <p className="mb-2 text-xs text-task-text-muted">{data.saved_today ? `Saved ${data.saved_at ? formatDateTime(data.saved_at) : ""}${data.saved_by ? ` by ${data.saved_by}` : ""}.` : "Not set today: everyone in the store's CRM list takes turns."}</p>
              {data.pool.length ? (
                <ul className="space-y-1">
                  {data.pool.map((person) => (
                    <li key={person.id}>
                      <label className="flex min-h-10 items-center gap-2 text-sm">
                        <input checked={duty.has(person.id)} className="h-4 w-4 accent-gold" disabled={!data.can_manage} onChange={() => setDuty(toggle(duty, person.id))} type="checkbox" />
                        {person.name}
                      </label>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-task-text-muted">The store has no CRM yet.</p>}
              {data.can_manage ? <Button className="mt-3 min-h-10" disabled={busy || !data.pool.length} onClick={() => void save(() => saveCrmAvailability(branch, [...duty]), "Today's duty saved.")}>Save today's duty</Button> : null}
            </Panel>
            {data.can_manage ? (
              <Panel count={pool.size} title="The store's CRM list">
                <p className="mb-2 text-xs text-task-text-muted">{data.pool_configured ? "Walk-ins go in turn to these people." : "Not chosen yet: CRM role holders and CRM department staff of the store take turns."}</p>
                <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
                  {data.candidates.map((person) => (
                    <li key={person.id}>
                      <label className="flex min-h-10 items-center gap-2 text-sm">
                        <input checked={pool.has(person.id)} className="h-4 w-4 accent-gold" onChange={() => setPool(toggle(pool, person.id))} type="checkbox" />
                        {person.name}
                      </label>
                    </li>
                  ))}
                </ul>
                <Button className="mt-3 min-h-10" disabled={busy} onClick={() => void save(() => saveCrmBranchPool(branch, [...pool]), "CRM list saved.")} variant="secondary">Save the CRM list</Button>
              </Panel>
            ) : null}
          </div>
        ) : null}
      </ReadState>
    </div>
  );
}

function FormSetupPanel({ info, onSaved }: { info: CrmWorkspaceInfo; onSaved: () => void }) {
  const forms = useServerRead(loadPublishedForms, []);
  const families = useMemo(() => {
    const seen = new Map<string, { id: string; familyId: string; name: string; version: number }>();
    for (const item of forms.data ?? []) if (!seen.has(item.familyId) || seen.get(item.familyId)!.version < item.version) seen.set(item.familyId, item);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [forms.data]);
  const [family, setFamily] = useState(info.walkin_form.form_family_id ?? "");
  const chosen = families.find((item) => item.familyId === family) ?? null;
  const version = useServerRead(() => chosen ? loadFormVersion(chosen.id) : Promise.resolve(null), [chosen?.id]);
  const definition: FormTemplateDefinition | null = version.data?.definition ?? null;
  const [map, setMap] = useState<Record<string, string | readonly string[]>>({});
  useEffect(() => {
    if (!definition) return;
    const current = family === info.walkin_form.form_family_id ? info.walkin_form.field_map ?? {} : {};
    setMap(suggestCrmFieldMap(definition, CRM_WALKIN_TARGETS, current));
  }, [definition, family, info.walkin_form]);
  const issues = definition ? checkCrmFormBinding(definition, map, CRM_WALKIN_TARGETS) : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(info.not_bought_from);

  const saveBinding = async () => {
    setBusy(true); setError(null);
    try { await saveCrmFormBinding(family, map); resetCrmWorkspaceCache(); toast.success("Walk-in form saved."); onSaved(); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  const saveFrom = async () => {
    setBusy(true); setError(null);
    try { await saveCrmSettings(from); resetCrmWorkspaceCache(); toast.success("Not Bought start date saved."); onSaved(); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Panel title="Walk-in form">
        <p className="mb-3 text-sm text-task-text-muted">
          {info.walkin_form.configured ? <>Now: <span className="font-semibold text-task-text">{info.walkin_form.form_name}</span>. The newest published version is always used.</> : "No form chosen yet: walk-ins can be registered, but the visit form cannot open."}
        </p>
        <ReadState error={forms.error} hasData={!!forms.data} label="Loading forms" loading={forms.loading} onRetry={forms.reload}>
          <label className="block max-w-md"><span className="label">Forms Library form</span>
            <select className="field" onChange={(event) => setFamily(event.target.value)} value={family}>
              <option value="">Choose a published form</option>
              {families.map((item) => <option key={item.familyId} value={item.familyId}>{item.name} (v{item.version})</option>)}
            </select>
          </label>
        </ReadState>
        {chosen ? (
          <ReadState error={version.error} hasData={!!definition} label="Loading questions" loading={version.loading} onRetry={version.reload}>
            {definition ? (
              <div className="mt-4">
                <p className="mb-2 text-sm text-task-text-muted">Link each CRM answer to a question. Client name, Mobile and Visit status are needed.</p>
                <ul className="divide-y divide-task-border">
                  {CRM_WALKIN_TARGETS.map((target) => {
                    const linked = crmLinkedQuestions(map, target.key);
                    const candidates = crmTargetCandidates(definition, target);
                    return (
                      <li className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center sm:gap-3" key={target.key}>
                        <span>{target.label}{target.required ? <span className="text-danger"> *</span> : null}</span>
                        <select aria-label={target.label} className="field" disabled={linked.length > 1}
                          onChange={(event) => setMap((current) => { const next = { ...current }; if (event.target.value) next[target.key] = event.target.value; else delete next[target.key]; return next; })}
                          value={linked[0] ?? ""}>
                          <option value="">Not linked</option>
                          {candidates.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
                        </select>
                      </li>
                    );
                  })}
                </ul>
                {issues.length ? <div className="mt-3"><Notice tone="danger"><ul className="list-disc pl-4">{issues.slice(0, 8).map((issue) => <li key={`${issue.targetKey}-${issue.fieldKey}-${issue.message}`}>{issue.message}</li>)}</ul></Notice></div> : null}
                <Button className="mt-3 min-h-10" disabled={busy || issues.length > 0} onClick={() => void saveBinding()}>Use this form</Button>
              </div>
            ) : null}
          </ReadState>
        ) : null}
      </Panel>
      <Panel title="Not Bought start date">
        <p className="mb-2 text-sm text-task-text-muted">The Not Bought list and lifecycle count visits from this day (India time).</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className="sr-only">Start date</span><input aria-label="Not Bought start date" className="field" max={indiaToday()} onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
          <Button className="min-h-10" disabled={busy || !from || from === info.not_bought_from} onClick={() => void saveFrom()} variant="secondary">Save date</Button>
        </div>
      </Panel>
    </div>
  );
}
