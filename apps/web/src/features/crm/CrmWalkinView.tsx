import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { useVerifyStatuses } from "@/features/customers/useVerifyStatuses";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ClipboardList, Hourglass, UserRound, Users, type LucideIcon } from "@/components/icons";
import { toast } from "sonner";
import {
  currentCrmStore, hasPermission, type FormTemplateDefinition,
} from "@jewelos/core";
import { CRM_WALKIN_TARGETS, checkCrmFormBinding, crmLinkedQuestions, crmTargetCandidates, suggestCrmFieldMap } from "@jewelos/core/crmForms";
import { useOptionalAuth } from "@/auth/AuthContext";
import { copyFranchiseDefinition } from "@jewelos/data/users/franchiseSetup";
import { ByFranchise } from "@/components/ByFranchise";
import { Avatar } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { Drawer, EmptyState, Pager, Panel, Pill } from "@/features/customers/crmUi";
import {
  CRM_PAGE_SIZE, cancelCrmWalkin, loadCrmAvailability, loadCrmFranchiseForm, loadCrmQueue, loadFormVersion, loadPublishedForms, reassignCrmWalkin, takeOverCrmWalkin,
  saveCrmAvailability, saveCrmBranchPool, saveCrmFormBinding, saveCrmSettings,
  type CrmFormBinding, type CrmQueueEntry, type CrmQueueFilters, type CrmWorkspaceInfo,
} from "./api";
import { ReadState, formatPhone, indiaToday, resetCrmWorkspaceCache, useServerRead } from "./CrmShared";

/*
 * Client walk-in panels (owner brief 2026-12-07; every action an audited RPC of migration 0513). Since
 * 2026-12-14 they are CRM V2's walk-in tabs: the day's queue, CRM on duty and Form setup.
 */

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

const STATUS_TONE = { pending: "warning", completed: "success", cancelled: "muted" } as const;

/** The day's walk-ins. CRM V2 opens an entry's visit form inside CRM V2 (visitPath). */
type QueueCounts = Readonly<{ mine: number; all: number; waitingMine: number; waitingAll: number }>;

/** What each count card opens: the entries of the chosen status, mine and all, and the waiting ones. */
async function readQueueCounts(filters: Omit<CrmQueueFilters, "scope">): Promise<QueueCounts> {
  const total = (scope: CrmQueueFilters["scope"], status: CrmQueueFilters["status"]) => loadCrmQueue({ ...filters, scope, status }, 0).then((page) => page.total);
  const [mine, all] = await Promise.all([total("mine", filters.status), total("all", filters.status)]);
  if (filters.status === "pending") return { mine, all, waitingMine: mine, waitingAll: all };
  const [waitingMine, waitingAll] = await Promise.all([total("mine", "pending"), total("all", "pending")]);
  return { mine, all, waitingMine, waitingAll };
}

export function QueuePanel({ info, navigate, refresh, visitPath, heading, subheading, emptyAction }: {
  info: CrmWorkspaceInfo; navigate: (to: string) => void; refresh: number; visitPath: (queueId: string) => string;
  heading?: string; subheading?: string | null; emptyAction?: ReactNode;
}) {
  const auth = useOptionalAuth();
  const canManage = !!auth?.access && hasPermission(auth.access, "crm.manage_queue");
  const [scope, setScope] = useState<CrmQueueFilters["scope"]>(canManage ? "all" : "mine");
  const [status, setStatus] = useState<CrmQueueFilters["status"]>("pending");
  const [branch, setBranch] = useState("");
  const [day, setDay] = useState(info.today);
  const [page, setPage] = useState(0);
  const [acting, setActing] = useState<CrmQueueEntry | null>(null);
  const [taking, setTaking] = useState<string | null>(null);
  const [takeError, setTakeError] = useState<string | null>(null);
  const takeOver = async (entry: CrmQueueEntry) => {
    setTaking(entry.id); setTakeError(null);
    try {
      await takeOverCrmWalkin(entry.id);
      navigate(visitPath(entry.id));
    } catch (caught) {
      setTakeError(caught instanceof Error ? caught.message : "The visit could not be taken over.");
      reload();
    } finally {
      setTaking(null);
    }
  };
  const filters: CrmQueueFilters = { scope, status, branch_id: branch || null, day };
  const read = useServerRead(() => loadCrmQueue(filters, page), [scope, status, branch, day, page, refresh]);
  // The numbers on the cards; the list never waits for them.
  const cards = useServerRead(() => readQueueCounts({ status, branch_id: branch || null, day }), [status, branch, day, refresh]);
  const reload = () => { read.reload(); cards.reload(); };
  const verified = useVerifyStatuses(read.data?.rows.map((entry) => entry.client_code) ?? []);
  useEffect(() => { setPage(0); }, [scope, status, branch, day]);
  const counts = read.data?.counts;
  return (
    <section aria-label={heading ?? "Walk-ins"}>
      <div className="mb-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_auto]">
        {heading ? (
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">{heading}</h2>
            {subheading ? <p className="mt-0.5 hidden text-sm text-task-text-muted md:block">{subheading}</p> : null}
          </div>
        ) : null}
        <div className="grid grid-cols-3 gap-2 sm:gap-3 xl:col-span-2 xl:row-start-2 xl:max-w-2xl">
          <div aria-label="Whose entries" className="col-span-2 grid grid-cols-2 gap-2 sm:gap-3" role="group">
            <CountCard Icon={UserRound} label="Mine" onClick={() => setScope("mine")} pressed={scope === "mine"} tone="bg-tint-green text-tint-green-ink" value={cards.data?.mine} />
            <CountCard Icon={Users} label="All I Can See" onClick={() => setScope("all")} pressed={scope === "all"} tone="bg-tint-gold text-tint-gold-ink" value={cards.data?.all} />
          </div>
          <CountCard Icon={Hourglass} label="Waiting" onClick={() => setStatus("pending")} pressed={status === "pending"} tone="bg-tint-amber text-tint-amber-ink" value={scope === "mine" ? cards.data?.waitingMine : cards.data?.waitingAll} />
        </div>
        <div className="grid gap-2 sm:grid-cols-3 sm:gap-3 xl:col-start-2 xl:row-start-1">
          <FilterField label="Status">
            <select aria-label="Status" className="field" onChange={(event) => setStatus(event.target.value as CrmQueueFilters["status"])} value={status}>
              <option value="pending">Waiting{counts ? ` (${counts.pending})` : ""}</option>
              <option value="completed">Completed{counts ? ` (${counts.completed})` : ""}</option>
              <option value="cancelled">Cancelled{counts ? ` (${counts.cancelled})` : ""}</option>
              <option value="all">All</option>
            </select>
          </FilterField>
          <FilterField label="Store / Branch">
            <select aria-label="Store" className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              <option value="">All my stores</option>
              {info.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </FilterField>
          <FilterField label="Date">
            <input aria-label="Day" className="field" max={info.today} onChange={(event) => setDay(event.target.value || info.today)} type="date" value={day} />
          </FilterField>
        </div>
      </div>
      {takeError ? <div className="mb-3"><Notice tone="danger">{takeError}</Notice></div> : null}
      {counts && counts.unassigned > 0 ? <div className="mb-3"><Notice tone="task">{counts.unassigned} waiting {counts.unassigned === 1 ? "entry has" : "entries have"} no CRM yet.</Notice></div> : null}
      <ReadState error={read.error} hasData={!!read.data} label="Loading the queue" loading={read.loading} onRetry={read.reload}>
        {read.data && read.data.rows.length ? (
          <ul className="divide-y divide-task-border">
            {read.data.rows.map((entry) => (
              <li className="flex flex-col gap-2.5 py-3 text-sm sm:flex-row sm:items-center sm:gap-3" key={entry.id}>
                <span className="flex min-w-0 items-center gap-3 sm:flex-1"><Avatar name={entry.client_name} size={44} /><span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words text-[15px] font-bold text-task-text">{entry.client_name}</span>
                    {entry.client_code ? <VerificationBadge status={verified[entry.client_code]} /> : null}
                    <Pill tone={STATUS_TONE[entry.status]}>{entry.status === "pending" ? (entry.has_draft ? "Draft saved" : "Waiting") : entry.status === "completed" ? "Completed" : "Cancelled"}</Pill>
                    {entry.is_existing_client ? null : <Pill tone="gold">New</Pill>}
                  </span>
                  <span className="mt-0.5 block text-xs text-task-text-muted sm:truncate">
                    {[formatPhone(entry.phone), entry.client_code, entry.branch, entry.business_day < info.today ? `Waiting since ${entry.business_day}` : formatTime(entry.registered_at), entry.assigned_name ?? "Unassigned"].filter(Boolean).join(" · ")}
                  </span></span>
                </span>
                <span className="flex gap-2 sm:pr-0 [&>*]:min-h-11 [&>*]:flex-1 sm:[&>*]:min-h-9 sm:[&>*]:flex-none">
                  {entry.status === "pending" && entry.can_work === false ? (
                    // A colleague's visit (migration 0560): take it over, then continue the same form and answers.
                    <Button className="min-h-9" disabled={taking === entry.id} onClick={() => void takeOver(entry)} variant="primary">{taking === entry.id ? "Taking over…" : "Take over"}</Button>
                  ) : entry.status !== "cancelled" ? <Button className="min-h-9" onClick={() => navigate(visitPath(entry.id))} variant={entry.status === "pending" ? "primary" : "secondary"}>{entry.status === "pending" ? (entry.has_draft ? "Continue" : "Open") : "View"}</Button> : null}
                  {read.data?.can_manage && entry.status === "pending" ? <Button className="min-h-9" onClick={() => setActing(entry)} variant="secondary">Manage</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center px-4 pb-10 pt-8 text-center">
            <ClipboardList aria-hidden className="h-14 w-14 text-task-text-muted/60" strokeWidth={1.25} />
            <p className="mt-3 text-lg font-semibold text-task-text">No Walk-ins Found</p>
            <p className="mt-1 text-sm text-task-text-muted">Nothing matches these choices.</p>
            {emptyAction ? <div className="mt-4">{emptyAction}</div> : null}
          </div>
        )}
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
      {acting ? <ManageEntry entry={acting} info={info} onClose={() => setActing(null)} onDone={() => { setActing(null); reload(); }} /> : null}
    </section>
  );
}

/** One count that is also a filter: pressing it shows exactly the entries it counts. */
function CountCard({ Icon, label, value, tone, pressed, onClick }: { Icon: LucideIcon; label: string; value: number | undefined; tone: string; pressed: boolean; onClick: () => void }) {
  return (
    <button aria-pressed={pressed} className={cn(
      "flex min-h-16 min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-shadow sm:px-4",
      tone, pressed && "ring-2 ring-inset ring-gold",
    )} onClick={onClick} type="button">
      <Icon aria-hidden className="hidden shrink-0 sm:block" size={26} weight="duotone" />
      <span className="flex min-w-0 flex-col-reverse">
        <span className="block truncate text-[13px] font-semibold">{label}</span>
        <span className="block text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em] tabular-nums">{value === undefined ? "–" : value.toLocaleString("en-IN")}</span>
      </span>
    </button>
  );
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 sm:block xl:w-44">
      <span className="text-xs font-semibold text-task-text sm:mb-1 sm:block">{label}</span>
      {children}
    </label>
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

export function AvailabilityPanel({ info }: { info: CrmWorkspaceInfo }) {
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
                <p className="mb-2 text-xs text-task-text-muted">{data.pool_configured ? "Walk-ins go in turn to these people." : "Not chosen yet: CRM department staff of the store take turns."}</p>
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

export function FormSetupPanel({ info, onSaved }: { info: CrmWorkspaceInfo; onSaved: () => void }) {
  return (
    <div className="space-y-6">
      <ByFranchise section={`crm.${currentCrmStore()}.walkin_form`}>{(franchise, setup) => franchise
        ? <FranchiseForm canCopy={!!setup?.can_switch} franchise={franchise} />
        : <WalkinForm bound={info.walkin_form} onSaved={onSaved} />}</ByFranchise>
      <NotBoughtFrom info={info} onSaved={onSaved} />
    </div>
  );
}

/** One franchise's walk-in form (0694). Duplicate makes its own form from the one it uses, ready to change in Forms Library. */
function FranchiseForm({ franchise, canCopy }: { franchise: Readonly<{ id: string; name: string }>; canCopy: boolean }) {
  const read = useServerRead(() => loadCrmFranchiseForm(franchise.id), [franchise.id]);
  const [busy, setBusy] = useState(false);
  const bound = read.data;
  const duplicate = async () => {
    if (!bound?.form_family_id) return;
    setBusy(true);
    try {
      const copy = await copyFranchiseDefinition("form", bound.form_family_id, null, franchise.id);
      await saveCrmFormBinding(copy.id, bound.field_map ?? {}, franchise.id);
      resetCrmWorkspaceCache(); read.reload(); toast.success(`${copy.name} is now ${franchise.name}'s form. Change its questions in Forms Library.`);
    } catch (caught) { toast.error(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <ReadState error={read.error} hasData={!!bound} label="Loading the walk-in form" loading={read.loading} onRetry={read.reload}>
      {bound ? <WalkinForm action={canCopy && bound.form_family_id ? <Button disabled={busy} onClick={() => void duplicate()} variant="secondary">{busy ? "Duplicating…" : `Duplicate for ${franchise.name}`}</Button> : null}
        bound={bound} franchise={franchise} key={bound.form_family_id ?? ""} onSaved={read.reload} /> : null}
    </ReadState>
  );
}

function WalkinForm({ bound, onSaved, franchise = null, action = null }: { bound: CrmFormBinding; onSaved: () => void; franchise?: Readonly<{ id: string; name: string }> | null; action?: ReactNode }) {
  const forms = useServerRead(loadPublishedForms, []);
  const families = useMemo(() => {
    const seen = new Map<string, { id: string; familyId: string; name: string; version: number }>();
    for (const item of forms.data ?? []) if (!seen.has(item.familyId) || seen.get(item.familyId)!.version < item.version) seen.set(item.familyId, item);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [forms.data]);
  const [family, setFamily] = useState(bound.form_family_id ?? "");
  const chosen = families.find((item) => item.familyId === family) ?? null;
  const version = useServerRead(() => chosen ? loadFormVersion(chosen.id) : Promise.resolve(null), [chosen?.id]);
  const definition: FormTemplateDefinition | null = version.data?.definition ?? null;
  const [map, setMap] = useState<Record<string, string | readonly string[]>>({});
  useEffect(() => {
    if (!definition) return;
    const current = family === bound.form_family_id ? bound.field_map ?? {} : {};
    setMap(suggestCrmFieldMap(definition, CRM_WALKIN_TARGETS, current));
  }, [definition, family, bound]);
  const issues = definition ? checkCrmFormBinding(definition, map, CRM_WALKIN_TARGETS) : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveBinding = async () => {
    setBusy(true); setError(null);
    try { await saveCrmFormBinding(family, map, franchise?.id); resetCrmWorkspaceCache(); toast.success("Walk-in form saved."); onSaved(); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Panel title={franchise ? `Walk-in form of ${franchise.name}` : "Walk-in form"}>
        <p className="mb-3 text-sm text-task-text-muted">
          {bound.configured ? <>Now: <span className="font-semibold text-task-text">{bound.form_name}</span>. The newest published version is always used. CRM V1 and CRM V2 each have their own form.</> : "No form chosen yet: walk-ins can be registered, but the visit form cannot open."}
        </p>
        {action ? <div className="mb-3">{action}</div> : null}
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
    </div>
  );
}

function NotBoughtFrom({ info, onSaved }: { info: CrmWorkspaceInfo; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(info.not_bought_from);
  const saveFrom = async () => {
    setBusy(true); setError(null);
    try { await saveCrmSettings(from); resetCrmWorkspaceCache(); toast.success("Not Bought start date saved."); onSaved(); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  return (
    <>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Panel title="Not Bought start date">
        <p className="mb-2 text-sm text-task-text-muted">The Not Bought list and lifecycle count visits from this day (India time).</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className="sr-only">Start date</span><input aria-label="Not Bought start date" className="field" max={indiaToday()} onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
          <Button className="min-h-10" disabled={busy || !from || from === info.not_bought_from} onClick={() => void saveFrom()} variant="secondary">Save date</Button>
        </div>
      </Panel>
    </>
  );
}
