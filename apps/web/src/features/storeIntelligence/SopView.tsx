import { useEffect, useState } from "react";
import { checklistChanges, checklistFault, checkState, type ChecklistArea, type ChecklistDraft, type ChecklistPage, type ChecklistStep, type ChecklistTrial } from "@jewelos/core";
import { fetchChatPage } from "@jewelos/data";
import { applyChecklist, copyChecklist, dropChecklist, fetchChecklistPage, fetchSopDocuments, makeChecklist, saveChecklist, tryChecklist } from "@jewelos/data/recordingChecklist";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "@/components/icons";
import { Chip, LinkButton, Pills } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { siPath } from "./routes";
import { Drawer, EmptyState, ErrorState, Panel, SkeletonRows, Tick, useFlash, whenText } from "./ui";
import { useLoad } from "./useLoad";

type Page = "now" | "draft" | "documents";
const WHY: Readonly<Record<string, string>> = { timeout: "It took too long. Choose fewer documents.", too_long: "The answer was too long. Choose fewer documents.", nothing_found: "No steps of a sale were found in these documents." };

/** How a sale should go: the checklist in use, and for those who manage it the draft and the documents it is made from. */
export function SopView({ navigate }: { navigate: (path: string) => void }) {
  const [busy, setBusy] = useState(false); const page = useLoad(fetchChecklistPage, [], busy ? 4000 : undefined);
  const [chosen, setChosen] = useState<Page | null>(null); const [flash, setFlash] = useFlash(); const [error, setError] = useState<string | null>(null);
  const d = page.data; const draft = d?.draft ?? null;
  const waits = draft?.state === "making" || !!draft?.trials.some((trial) => trial.state === "pending" || trial.state === "leased"); useEffect(() => setBusy(waits), [waits]);
  if (page.error && !d) return <ErrorState message={page.error} onRetry={page.reload} />;
  if (!d) return <SkeletonRows label="Loading" rows={5} />;
  const view = chosen === "draft" && !draft ? "now" : chosen ?? (draft ? "draft" : "now");
  const act = async (work: () => Promise<unknown>, said: string, next?: Page) => { setError(null); try { await work(); setFlash(said); if (next) setChosen(next); return true; } catch (cause) { setError((cause as Error).message); return false; } finally { page.reload(); } };
  return <div className="space-y-4">
    <PageTitle>SOP</PageTitle>
    {d.can_manage ? <Pills label="SOP pages" onChange={setChosen} options={[{ value: "now" as const, label: "In use" }, ...(draft ? [{ value: "draft" as const, label: "Draft" }] : []), { value: "documents" as const, label: "Documents" }]} value={view} /> : null}
    {flash ? <Notice tone="success">{flash}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    {view === "documents" ? <Documents hasDraft={draft?.state === "ready"} navigate={navigate} onMake={(ids) => act(() => makeChecklist(ids), "Reading the documents.", "draft")} />
      : view === "draft" && draft ? draft.state === "making" ? <Panel><p aria-live="polite" className="text-[17px] font-bold text-task-text">Reading {draft.sources.length} {draft.sources.length === 1 ? "document" : "documents"}…</p><p className="text-[15px] text-task-text-muted">This takes one to five minutes. You can leave this page.</p></Panel>
        : draft.state === "failed" ? <EmptyState action={<Button onClick={() => setChosen("documents")} type="button">Choose documents</Button>} title={WHY[draft.error ?? ""] ?? "The checklist could not be made. Try again."} />
          : <Editor act={act} draft={draft} key={`${draft.id}-${draft.revision}`} navigate={navigate} page={d} />
        : <InUse onChange={d.can_manage && !draft ? () => void act(copyChecklist, "Change it here. Nothing changes until you press Use this checklist.", "draft") : undefined} page={d} />}
  </div>;
}

const Tags = ({ step, change }: { step: ChecklistStep; change?: "new" | "changed" | undefined }) => <>{change ? <Chip tone={change === "new" ? "green" : "amber"}>{change === "new" ? "New" : "Changed"}</Chip> : null}{step.must ? <Chip tone="gold">Must</Chip> : null}{step.how === "recording" ? null : <Chip>{step.how === "manager" ? "Manager looks" : "Not checked"}</Chip>}</>;
const From = ({ step }: { step: ChecklistStep }) => step.source ? <p className="text-[13px] text-task-text-muted">“{step.source.text}” <b>{[step.source.title, step.source.heading].filter(Boolean).join(", ")}</b></p> : null;

function InUse({ page: { active }, onChange }: { page: ChecklistPage; onChange?: (() => void) | undefined }) {
  const old = active.sources.filter((item) => item.newer || item.gone).map((item) => item.title);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-[15px] text-task-text-muted">{active.sources.length ? `From ${active.sources.length} ${active.sources.length === 1 ? "document" : "documents"}` : "The list JewelOS came with"}{active.since ? `, in use since ${whenText(active.since)}` : ""}</p>{onChange ? <Button onClick={onChange} type="button" variant="secondary">Change</Button> : null}</div>
    {onChange && old.length ? <Notice>Changed in Ask Kiara since: {old.join(", ")}. Make the checklist again to use it.</Notice> : null}
    {active.areas.map((area) => <Panel key={area.label} title={area.label}><ul className="divide-y divide-task-border">{area.steps.map((step) => <li key={step.key}><details className="group py-1"><summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 py-1.5 text-[15px] font-semibold text-task-text"><span className="min-w-0 flex-[1_1_12rem]">{step.label}{step.when ? <span className="block text-[13px] font-normal text-task-text-muted">{step.when}</span> : null}</span><Tags step={step} /></summary>{step.source ? <From step={step} /> : <p className="text-[13px] text-task-text-muted">Not from a document.</p>}</details></li>)}</ul></Panel>)}
  </>;
}

function Documents({ hasDraft, navigate, onMake }: { hasDraft: boolean; navigate: (path: string) => void; onMake: (ids: readonly string[]) => Promise<boolean> }) {
  const { data, error, reload } = useLoad(fetchSopDocuments, []); const [picked, setPicked] = useState<readonly string[] | null>(null); const [find, setFind] = useState(""); const [busy, setBusy] = useState(false);
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <SkeletonRows label="Loading documents" rows={6} />;
  // First time: what belongs to Sales. Later: what the checklist in use was made from.
  const used = data.filter((item) => item.in_use); const ids = picked ?? (used.length ? used : data.filter((item) => item.departments.includes("SALES"))).map((item) => item.id);
  const groups = [...new Set(data.map((item) => item.departments.join(", ") || "Everyone"))].sort((a, b) => Number(b.includes("SALES")) - Number(a.includes("SALES"))); const has = (title: string) => title.toLowerCase().includes(find.trim().toLowerCase());
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3"><input aria-label="Find a document" className="field max-w-sm flex-1" onChange={(event) => setFind(event.target.value)} placeholder="Find a document" type="search" value={find} /><LinkButton onClick={() => navigate("/ask-kiara?tab=knowledge")}>Add or change in Ask Kiara</LinkButton></div>
    {data.length ? groups.map((group) => { const items = data.filter((item) => (item.departments.join(", ") || "Everyone") === group && has(item.title)); return items.length ? <Panel key={group} title={group}>{items.map((item) => <Tick checked={ids.includes(item.id)} key={item.id} onChange={(on) => setPicked(on ? [...ids, item.id] : ids.filter((id) => id !== item.id))}><span className="min-w-0 break-words">{item.title}</span></Tick>)}</Panel> : null; }) : <EmptyState title="No documents in Ask Kiara yet" />}
    <div className="sticky bottom-0 bg-task-bg py-3"><Button className="min-h-[54px] w-full text-[17px]" disabled={busy || !ids.length || ids.length > 40} onClick={() => { if (hasDraft && !window.confirm("This replaces the draft. Go on?")) return; setBusy(true); void onMake(ids).then(() => setBusy(false)); }} type="button">{busy ? "Starting…" : `Make checklist from ${ids.length}`}</Button></div>
  </>;
}

const swap = <T,>(list: readonly T[], at: number, by: number): T[] => { const next = [...list]; const [item] = next.splice(at, 1); next.splice(at + by, 0, item!); return next; }; // `at` is a row on screen.
function Move({ what, at, last, onMove, onRemove }: { what: string; at: number; last: number; onMove: (by: number) => void; onRemove: () => void }) {
  const button = (label: string, Icon: typeof Plus, off: boolean, run: () => void) => <Button aria-label={`${label}: ${what}`} className="size-11 p-0" disabled={off} onClick={run} type="button" variant="ghost"><Icon aria-hidden className="size-4" /></Button>;
  return <span className="flex shrink-0">{button("Up", ChevronUp, !at, () => onMove(-1))}{button("Down", ChevronDown, at === last, () => onMove(1))}{button("Remove", Trash2, false, onRemove)}</span>;
}

function Editor({ draft, page, act, navigate }: { draft: ChecklistDraft; page: ChecklistPage; act: (work: () => Promise<unknown>, said: string, next?: Page) => Promise<boolean>; navigate: (path: string) => void }) {
  const [areas, setAreas] = useState<readonly ChecklistArea[]>(draft.areas); const [trying, setTrying] = useState(false); const [busy, setBusy] = useState(false); const [fault, setFault] = useState<string | null>(null);
  const changed = areas !== draft.areas; const changes = checklistChanges(page.active.areas, areas); const count = areas.reduce((sum, area) => sum + area.steps.length, 0);
  const setArea = (at: number, patch: Partial<ChecklistArea>) => setAreas(areas.map((area, i) => (i === at ? { ...area, ...patch } : area)));
  const run = (work: () => Promise<unknown>, said: string, next?: Page) => { const wrong = checklistFault(areas); setFault(wrong); if (wrong) return; setBusy(true); void act(work, said, next).then(() => setBusy(false)); };
  const fresh = (): ChecklistStep => ({ key: `own_${crypto.randomUUID().slice(0, 8)}`, label: "", must: false, how: "recording", when: null, source: null });
  return <>
    <p className="text-[15px] text-task-text-muted">{count} steps from {draft.sources.length} documents. {[...changes.of.values()].filter((item) => item === "new").length} new, {[...changes.of.values()].filter((item) => item === "changed").length} changed.</p>
    {changes.gone.length ? <details className="text-[15px] text-task-text"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold">No longer checked: {changes.gone.length}</summary><p className="text-task-text-muted">{changes.gone.join(", ")}</p></details> : null}
    {draft.trials.filter((trial) => trial.current).map((trial) => <Trial areas={draft.areas} key={trial.session_id} navigate={navigate} trial={trial} />)}
    {areas.map((area, a) => <Panel key={a}>
      <div className="flex items-center gap-1"><input aria-label="Area" className="field min-w-0 flex-1 font-bold" maxLength={80} onChange={(event) => setArea(a, { label: event.target.value })} value={area.label} /><Move at={a} last={areas.length - 1} onMove={(by) => setAreas(swap(areas, a, by))} onRemove={() => setAreas(areas.filter((_, i) => i !== a))} what={area.label} /></div>
      <ul className="divide-y divide-task-border">{area.steps.map((step, i) => <li key={step.key}><Step at={i} change={changes.of.get(step.key)} last={area.steps.length - 1} onChange={(patch) => setArea(a, { steps: area.steps.map((item, n) => (n === i ? { ...item, ...patch } : item)) })} onMove={(by) => setArea(a, { steps: swap(area.steps, i, by) })} onRemove={() => setArea(a, { steps: area.steps.filter((_, n) => n !== i) })} step={step} /></li>)}</ul>
      <Button onClick={() => setArea(a, { steps: [...area.steps, fresh()] })} type="button" variant="ghost"><Plus aria-hidden className="size-4" />Add step</Button>
    </Panel>)}
    <Button onClick={() => setAreas([...areas, { label: "", steps: [fresh()] }])} type="button" variant="ghost"><Plus aria-hidden className="size-4" />Add area</Button>
    <div className="sticky bottom-0 space-y-2 bg-task-bg py-3">
      {fault ? <p className="text-sm text-danger" role="alert">{fault}</p> : null}{page.can_use ? null : <p className="text-[13px] text-task-text-muted">Another person must approve what you wrote.</p>}
      <div className="flex flex-wrap gap-2">
        {changed ? <Button className="min-h-[54px] flex-1 text-[17px]" disabled={busy} onClick={() => run(() => saveChecklist(draft.id, draft.revision, areas), "Saved.")} type="button">Save</Button>
          : <><Button className="min-h-[54px] flex-1 text-[17px]" disabled={busy || !page.can_use} onClick={() => { if (window.confirm("New chats will be checked with this list. Chats that are reviewed keep their result.")) run(() => applyChecklist(draft.id, draft.revision), "New chats are checked with this list.", "now"); }} type="button">Use this checklist</Button><Button className="min-h-[54px]" disabled={busy} onClick={() => setTrying(true)} type="button" variant="secondary">Try it</Button></>}
        <Button className="min-h-[54px]" disabled={busy} onClick={() => { if (changed) setAreas(draft.areas); else if (window.confirm("Throw this draft away?")) void act(() => dropChecklist(draft.id), "Draft thrown away.", "now"); }} type="button" variant="ghost">{changed ? "Undo" : "Throw away"}</Button>
      </div>
    </div>
    {trying ? <TryDrawer onClose={() => setTrying(false)} onTry={async (ids) => { if (await act(() => tryChecklist(draft.id, draft.revision, ids), "Being tried. The result shows here in a few minutes.")) setTrying(false); }} /> : null}
  </>;
}

const Words = ({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (value: string) => void }) => <label className="block"><span className="label">{label}</span><input className="field" maxLength={max} onChange={(event) => onChange(event.target.value)} value={value} /></label>;
function Step({ step, change, at, last, onChange, onMove, onRemove }: { step: ChecklistStep; change?: "new" | "changed" | undefined; at: number; last: number; onChange: (patch: Partial<ChecklistStep>) => void; onMove: (by: number) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(!step.label);
  return <div className="py-1.5">
    <div className="flex items-center gap-1"><button aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2 text-left text-[15px] font-semibold text-task-text" onClick={() => setOpen(!open)} type="button"><span className="min-w-0 flex-[1_1_10rem]">{step.label || "New step"}</span><Tags change={change} step={step} /></button><Move at={at} last={last} onMove={onMove} onRemove={onRemove} what={step.label || "New step"} /></div>
    {open ? <div className="space-y-2 pb-2">
      <Words label="What was done" max={80} onChange={(label) => onChange({ label })} value={step.label} />
      <Words label="Only when (empty: always)" max={200} onChange={(when) => onChange({ when: when || null })} value={step.when ?? ""} />
      <label className="block"><span className="label">How it is checked</span><select className="field" onChange={(event) => onChange({ how: event.target.value as ChecklistStep["how"] })} value={step.how}><option value="recording">From the recording</option><option value="manager">By the manager</option><option value="none">Not checked</option></select></label>
      <Tick checked={step.must} onChange={(must) => onChange({ must })}>Must. Counts twice.</Tick><From step={step} />
    </div> : null}
  </div>;
}

const STATE = { done: ["Done", "green"], partial: ["Partly", "amber"], missed: ["Missed", "rose"] } as const;
/** What a try found, in the order of the checklist. Seen only here. */
function Trial({ trial, areas, navigate }: { trial: ChecklistTrial; areas: readonly ChecklistArea[]; navigate: (path: string) => void }) {
  const checks = trial.result?.checks ?? []; const heard = areas.flatMap((area) => area.steps).filter((step) => step.how === "recording");
  return <Panel action={<LinkButton onClick={() => navigate(siPath.conversation(trial.session_id))}>Open chat</LinkButton>} title={`Try: ${trial.title ?? `chat of ${whenText(trial.recorded_at)}`}`}>
    {trial.state === "dead" ? <p className="text-sm text-danger">This chat could not be checked.</p> : !trial.result ? <p className="text-sm text-task-text-muted">Being checked…</p> : !checks.length ? <p className="text-sm text-task-text-muted">Too little was said to check it.</p>
      : <details><summary className="min-h-11 cursor-pointer py-2.5 text-[15px] font-semibold text-task-text">{checks.filter((check) => check.rating !== null && checkState(check.rating) === "done").length} of {checks.length} done</summary>
        <ul className="divide-y divide-task-border">{heard.map(({ key, label }) => { const check = checks.find((item) => item.key === key); const state = check && check.rating !== null ? STATE[checkState(check.rating)] : null;
          return <li className="py-2 text-[15px] text-task-text" key={key}><span className="flex items-center justify-between gap-2">{label}<Chip tone={state?.[1] ?? "slate"}>{state?.[0] ?? "Not counted"}</Chip></span>{check?.gap ? <span className="block text-[13px] text-task-text-muted">{check.gap}</span> : check?.evidence[0] ? <span className="block text-[13px] text-task-text-muted">“{check.evidence[0].quote}”</span> : null}</li>; })}</ul></details>}
  </Panel>;
}

function TryDrawer({ onClose, onTry }: { onClose: () => void; onTry: (ids: readonly string[]) => Promise<void> }) {
  const { data, error, reload } = useLoad(() => fetchChatPage({ stage: "ready" }, 0), []); const [ids, setIds] = useState<readonly string[]>([]); const [busy, setBusy] = useState(false); const rows = (data?.rows ?? []).filter((row) => row.transcript_ready && !row.retention_expired);
  return <Drawer footer={<Button className="flex-1" disabled={busy || !ids.length} onClick={() => { setBusy(true); void onTry(ids).then(() => setBusy(false)); }} type="button">{busy ? "Starting…" : `Try on ${ids.length || "up to 3"}`}</Button>} onClose={onClose} title="Try it on chats">
    {error && !data ? <ErrorState message={error} onRetry={reload} /> : !data ? <SkeletonRows label="Loading chats" rows={4} /> : rows.length ? rows.map((row) => <Tick checked={ids.includes(row.id)} key={row.id} onChange={(on) => setIds(on ? [...ids, row.id].slice(-3) : ids.filter((id) => id !== row.id))}><span><b>{row.analysis?.title ?? "Chat"}</b><span className="block text-[13px] text-task-text-muted">{row.employee_name}, {whenText(row.created_at)}</span></span></Tick>) : <EmptyState title="No chats with text yet" />}
  </Drawer>;
}
