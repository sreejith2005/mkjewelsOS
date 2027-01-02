import { useEffect, useMemo, useRef, useState } from "react";
import { formatKolkataDateTime, migrationBlocks, migrationColumns, migrationEndSteps, migrationHeader, migrationNames, migrationStatuses, migrationWorkSteps, planMigration, suggestLeads, suggestMigration, suggestMigrationPeople, suggestMigrationRules, type MigrationHistory, type MigrationMapping, type MigrationRule, type MigrationSheet, type MigrationTarget } from "@jewelos/core";
import { checkFmsMigration, getFmsMigration, listFmsMigrations, loadMigrationTarget, retryFmsMigration, runFmsMigration, undoFmsMigration, type FmsMigrationBatch, type FmsMigrationItem } from "@jewelos/data/fms/migration";
import { Button, Modal, Notice } from "@/components/ui";
import type { FmsFlowRow } from "./api";
import { readFmsSheetFile } from "./uploadFile";

const message = (error: unknown) => error instanceof Error ? error.message : "The migration could not continue.";
const number = (value: number) => value.toLocaleString("en-IN");
const STATUS: Readonly<Record<string, string>> = {
  new: "New", update: "Changed in the file, will be updated", unchanged: "Already here, no change", worked: "Already worked on here, left alone", deleted: "Deleted here earlier, left out", taken: "Reference used by another run",
  imported: "Imported", updated: "Updated", failed: "Could not be imported", leftovers: "Rows without a record",
};
type Tab = "columns" | "statuses" | "people" | "check";
const TABS: readonly { id: Tab; label: string }[] = [{ id: "columns", label: "1. Columns" }, { id: "statuses", label: "2. Statuses" }, { id: "people", label: "3. People" }, { id: "check", label: "4. Check" }];

function Pick({ label, value, onChange, options, empty, disabled }: { label: string; value: string; onChange: (value: string) => void; options: readonly { value: string; label: string }[]; empty?: string; disabled?: boolean }) {
  return <label className="block min-w-0"><span className="label">{label}</span><select className="field" disabled={disabled} onChange={(event) => onChange(event.target.value)} value={value}>
    {empty !== undefined ? <option value="">{empty}</option> : null}{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

/** Brings the Excel file an FMS was kept in into the workflow: records, every follow-up, and their real dates. */
export function FmsMigrationWorkspace({ flow, onClose, onOpenRun, onDone }: { flow: FmsFlowRow; onClose: () => void; onOpenRun: (id: string) => void; onDone: () => void }) {
  const [target, setTarget] = useState<MigrationTarget | null>(null);
  const [past, setPast] = useState<Awaited<ReturnType<typeof listFmsMigrations>> | null>(null);
  const [file, setFile] = useState<{ name: string; sheets: MigrationSheet[] } | null>(null);
  const [mapping, setMapping] = useState<MigrationMapping | null>(null);
  const [tab, setTab] = useState<Tab>("columns");
  const [batch, setBatch] = useState<FmsMigrationBatch | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const alive = useRef(true); const pause = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    Promise.all([loadMigrationTarget(flow.id, flow.start_mode ?? "form"), listFmsMigrations(flow.id)]).then(([nextTarget, nextPast]) => { if (active) { setTarget(nextTarget); setPast(nextPast); } }, (caught) => { if (active) setError(message(caught)); });
    return () => { active = false; };
  }, [flow.id, flow.start_mode, reload]);

  const statuses = useMemo(() => file && mapping ? migrationStatuses(file.sheets, mapping) : [], [file, mapping]);
  const names = useMemo(() => file && mapping ? migrationNames(file.sheets, mapping) : [], [file, mapping]);
  const plan = useMemo(() => file && mapping && target && tab === "check" ? planMigration(file.sheets, target, mapping, new Date()) : null, [file, mapping, target, tab]);

  const act = async (label: string, work: () => Promise<void>) => {
    setError(""); setBusy(label);
    try { await work(); } catch (caught) { if (alive.current) setError(message(caught)); } finally { if (alive.current) setBusy(""); }
  };
  const read = (chosen: File) => act("Reading the file…", async () => {
    const sheets = (await readFmsSheetFile(chosen)).map((sheet): MigrationSheet => ({ name: sheet.name, rows: sheet.rows.map((row) => row.map((cell) => cell !== null && typeof cell === "object" && !(cell instanceof Date) ? null : cell)) }));
    if (!sheets.some((sheet) => sheet.rows.length > 1)) throw new Error("This file has no rows.");
    setBatch(null); setFile({ name: chosen.name, sheets }); setMapping(suggestMigration(sheets, target!, past?.mapping)); setTab("columns");
  });
  /** A changed layout has other statuses and names; choices that still fit stay. */
  const layout = (patch: Partial<MigrationMapping>) => {
    if (!file || !mapping || !target) return;
    const next = { ...mapping, ...patch };
    setMapping({ ...next, rules: suggestMigrationRules(target, migrationStatuses(file.sheets, next), next.rules), people: suggestMigrationPeople(target, migrationNames(file.sheets, next), next.people) });
  };
  const run = (start: FmsMigrationBatch) => act("Importing…", async () => {
    pause.current = false; let current = start;
    while (alive.current && !pause.current) {
      current = await runFmsMigration(current.id);
      if (alive.current) setBatch(current);
      if (current.status === "done") break;
    }
    if (alive.current) { onDone(); setReload((value) => value + 1); }
  });
  const send = () => act("Sending the file…", async () => {
    if (!plan || !mapping || !file) return;
    setBatch(await checkFmsMigration({ flowId: flow.id, fileName: file.name, mapping, records: plan.records, leftovers: plan.leftovers, rowCount: plan.rowCount }, (sent) => { if (alive.current) setBusy(`Sending the file… ${number(sent)} of ${number(plan.records.length)}`); }));
  });

  const unsure = statuses.filter((item) => mapping && !mapping.rules[item.key]?.sure).length;
  return <Modal onClose={busy ? () => undefined : onClose} title={`Data migration · ${flow.name}`} wide>
    <div className="space-y-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {batch ? <Result batch={batch} busy={busy} onBack={() => { setBatch(null); setReload((value) => value + 1); }} onOpenRun={onOpenRun} onPause={() => { pause.current = true; setBusy("Stopping…"); }} onRetry={() => void act("Retrying…", async () => { const next = await retryFmsMigration(batch.id); setBatch(next); })} onRun={() => void run(batch)} />
        : <>
          <label className="block"><span className="label">Excel file of this FMS</span><input accept=".xlsx,.csv" className="field" disabled={!target || !past || Boolean(busy)} onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) void read(chosen); }} type="file" /></label>
          {busy ? <p className="text-sm text-soft-grey" role="status">{busy}</p> : null}
          {file && mapping && target ? <>
            <div aria-label="Migration steps" className="flex flex-wrap gap-2" role="tablist">{TABS.map((item) => <button aria-selected={tab === item.id} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${tab === item.id ? "border-gold bg-gold/10" : "border-gold/20"}`} key={item.id} onClick={() => setTab(item.id)} role="tab" type="button">{item.label}{item.id === "statuses" && unsure ? ` (${unsure} to check)` : ""}</button>)}</div>
            {tab === "columns" ? <Columns file={file.sheets} layout={layout} mapping={mapping} /> : null}
            {tab === "statuses" ? <Statuses items={statuses} onChange={(key, rule) => setMapping({ ...mapping, rules: { ...mapping.rules, [key]: rule } })} rules={mapping.rules} target={target} /> : null}
            {tab === "people" ? <People mapping={mapping} names={names} onChange={(patch) => setMapping({ ...mapping, ...patch })} target={target} /> : null}
            {tab === "check" && plan ? <Check mapping={mapping} onChange={(patch) => setMapping({ ...mapping, ...patch })} plan={plan} target={target} /> : null}
            <div className="flex flex-wrap justify-end gap-2">
              {tab !== "check" ? <Button onClick={() => setTab(TABS[TABS.findIndex((item) => item.id === tab) + 1]!.id)}>Next</Button>
                : <Button disabled={Boolean(busy) || !plan || plan.blockers.length > 0} onClick={() => void send()}>Compare with JewelOS</Button>}
            </div>
          </> : <Past batches={past?.batches} onOpen={setBatch} onUndone={() => { onDone(); setReload((value) => value + 1); }} />}
        </>}
    </div>
  </Modal>;
}

function Columns({ file, mapping, layout }: { file: readonly MigrationSheet[]; mapping: MigrationMapping; layout: (patch: Partial<MigrationMapping>) => void }) {
  const sheets = file.map((sheet) => ({ value: sheet.name, label: `${sheet.name} (${number(Math.max(0, sheet.rows.length - 1))} rows)` }));
  const { leads, history } = mapping;
  const leadSheet = file.find((sheet) => sheet.name === leads.sheet)!; const historySheet = history.kind === "rows" ? file.find((sheet) => sheet.name === history.sheet) : undefined;
  const choices = (sheet: MigrationSheet, header: number) => migrationColumns(sheet, header).map((item) => ({ value: String(item.index), label: `${item.index + 1}. ${item.label}` }));
  const value = (column: number | null) => column === null ? "" : String(column); const index = (text: string) => text === "" ? null : Number(text);
  const row = (text: string, sheet: MigrationSheet) => Math.max(0, Math.min(sheet.rows.length - 1, Number(text) - 1 || 0));
  const openHistory = (kind: string) => {
    if (kind !== "rows") return layout({ history: { kind: kind as "blocks" | "none" } });
    const sheet = file.find((item) => item.name !== leads.sheet) ?? leadSheet; const header = migrationHeader(sheet);
    layout({ history: { kind: "rows", sheet: sheet.name, header, reference: 0, at: 0, stage: null, status: null, person: null, remark: null, nextDate: null } });
  };
  const set = (patch: Partial<Extract<MigrationHistory, { kind: "rows" }>>) => { if (history.kind === "rows") layout({ history: { ...history, ...patch } }); };
  const read = new Set([leads.sheet, ...(history.kind === "rows" ? [history.sheet] : [])]); const unread = file.filter((sheet) => !read.has(sheet.name));
  const lead = choices(leadSheet, leads.header);
  return <div className="space-y-4">
    <fieldset className="space-y-2 rounded-xl border border-gold/15 p-3"><legend className="px-1 text-sm font-semibold">Records: one row each</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <Pick label="Sheet" onChange={(name) => layout({ leads: suggestLeads(file.find((sheet) => sheet.name === name)!) })} options={sheets} value={leads.sheet} />
        <label className="block"><span className="label">Header row</span><input className="field" min={1} onChange={(event) => layout({ leads: suggestLeads(leadSheet, row(event.target.value, leadSheet)) })} type="number" value={leads.header + 1} /></label>
        <Pick label="Reference" onChange={(text) => layout({ leads: { ...leads, reference: Number(text) } })} options={lead} value={String(leads.reference)} />
        <Pick empty="None" label="Start date" onChange={(text) => layout({ leads: { ...leads, startedAt: index(text) } })} options={lead} value={value(leads.startedAt)} />
        <Pick empty="None" label="Name of the record" onChange={(text) => layout({ leads: { ...leads, title: index(text) } })} options={lead} value={value(leads.title)} />
        <Pick empty="None" label="Employee" onChange={(text) => layout({ leads: { ...leads, person: index(text) } })} options={lead} value={value(leads.person)} />
      </div>
    </fieldset>
    <fieldset className="space-y-2 rounded-xl border border-gold/15 p-3"><legend className="px-1 text-sm font-semibold">Follow-ups: the history</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <Pick label="Where it is" onChange={openHistory} options={[{ value: "rows", label: "In its own sheet, one row per follow-up" }, ...(migrationBlocks(leadSheet, leads.header).length ? [{ value: "blocks", label: "Beside each record, in PLANNED and ACTUAL columns" }] : []), { value: "none", label: "There is none" }]} value={history.kind} />
        {history.kind === "rows" && historySheet ? <>
          <Pick label="Sheet" onChange={(name) => set({ sheet: name, header: migrationHeader(file.find((sheet) => sheet.name === name)!) })} options={sheets} value={history.sheet} />
          <label className="block"><span className="label">Header row</span><input className="field" min={1} onChange={(event) => set({ header: row(event.target.value, historySheet) })} type="number" value={history.header + 1} /></label>
          <Pick label="Reference" onChange={(text) => set({ reference: Number(text) })} options={choices(historySheet, history.header)} value={String(history.reference)} />
          <Pick label="Date and time" onChange={(text) => set({ at: Number(text) })} options={choices(historySheet, history.header)} value={String(history.at)} />
          <Pick empty="None" label="Stage" onChange={(text) => set({ stage: index(text) })} options={choices(historySheet, history.header)} value={value(history.stage)} />
          <Pick empty="None" label="Status" onChange={(text) => set({ status: index(text) })} options={choices(historySheet, history.header)} value={value(history.status)} />
          <Pick empty="None" label="Employee" onChange={(text) => set({ person: index(text) })} options={choices(historySheet, history.header)} value={value(history.person)} />
          <Pick empty="None" label="Remark" onChange={(text) => set({ remark: index(text) })} options={choices(historySheet, history.header)} value={value(history.remark)} />
          <Pick empty="None" label="Next call date" onChange={(text) => set({ nextDate: index(text) })} options={choices(historySheet, history.header)} value={value(history.nextDate)} />
        </> : null}
      </div>
      {history.kind === "rows" ? <label className="flex min-h-11 items-center gap-2 text-sm"><input checked={mapping.afternoon} onChange={(event) => layout({ afternoon: event.target.checked })} type="checkbox" />Call times from 1:00 to 7:59 are afternoon or evening</label> : null}
    </fieldset>
    {unread.length ? <p className="text-xs text-soft-grey">Sheets not read: {unread.map((sheet) => sheet.name).join(", ")}.</p> : null}
  </div>;
}

function Statuses({ items, rules, target, onChange }: { items: ReturnType<typeof migrationStatuses>; rules: MigrationMapping["rules"]; target: MigrationTarget; onChange: (key: string, rule: MigrationRule) => void }) {
  const steps = migrationWorkSteps(target); const ends = migrationEndSteps(target);
  const stepOptions = steps.map((step) => ({ value: step.key, label: step.name }));
  const named = (key: string) => steps.filter((step) => step.name === steps.find((item) => item.key === key)?.name).length > 1;
  const [only, setOnly] = useState(false); const unsure = items.filter((item) => !rules[item.key]?.sure).length; const shown = only && unsure ? items.filter((item) => !rules[item.key]?.sure) : items;
  const follow = stepOptions.filter((option) => !named(option.value) || !/follow/i.test(option.label));
  return <div className="space-y-4">{unsure ? <label className="flex min-h-11 items-center gap-2 text-sm"><input checked={only} onChange={(event) => setOnly(event.target.checked)} type="checkbox" />Show only the {number(unsure)} to check</label> : null}{items.length ? [...new Set(shown.map((item) => item.stage))].map((stage) => <section className="space-y-2" key={stage}>
    <h3 className="font-semibold">{stage}</h3>
    <ul className="space-y-2">{shown.filter((item) => item.stage === stage).map((item) => {
      const rule = rules[item.key] ?? { step: "", answer: "", then: "stay" as const, sure: false };
      const step = target.steps.find((candidate) => candidate.key === rule.step);
      const question = step?.fields.find((field) => step.routes.some((route) => route.field === field.key));
      const set = (patch: Partial<MigrationRule>) => onChange(item.key, { ...rule, ...patch, sure: true });
      return <li className={`space-y-2 rounded-xl border p-3 ${rule.sure ? "border-gold/15" : "border-gold"}`} key={item.key}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><p className="min-w-0 break-words"><strong>{item.status || "No status"}</strong> · {number(item.count)}</p>{rule.sure ? null : <Button onClick={() => set({})} variant="ghost">Correct as it is</Button>}</div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Pick empty="Only closes the record" label="Recorded on" onChange={(key) => set({ step: key, answer: "" })} options={follow} value={rule.step} />
          {question ? <Pick empty="No answer" label={question.label} onChange={(answer) => set({ answer })} options={question.options} value={rule.answer} /> : <span />}
          <Pick label="Then" onChange={(then) => set({ then: then as MigrationRule["then"] })} options={[{ value: "stay", label: "Follow up again" }, ...follow.map((option) => ({ value: `step:${option.value}`, label: `Go to ${option.label}` })), ...ends.map((end) => ({ value: `end:${end.key}`, label: `Close: ${end.name}` }))]} value={rule.then} />
        </div>
      </li>;
    })}</ul>
  </section>) : <Notice>No follow-ups were found. Records open on the first step.</Notice>}</div>;
}

function People({ names, mapping, target, onChange }: { names: readonly { name: string; count: number }[]; mapping: MigrationMapping; target: MigrationTarget; onChange: (patch: Partial<MigrationMapping>) => void }) {
  const options = target.people.map((person) => ({ value: person.id, label: person.active ? person.name : `${person.name} (not active)` }));
  return <div className="space-y-3">
    <ul className="grid gap-2 sm:grid-cols-2">{names.map((item) => <li className="rounded-xl border border-gold/15 p-3" key={item.name}><Pick empty="Not in JewelOS: keep the name in the history" label={`${item.name} (${number(item.count)})`} onChange={(id) => onChange({ people: { ...mapping.people, [item.name]: id } })} options={options} value={mapping.people[item.name] ?? ""} /></li>)}</ul>
    <Pick empty="Choose an employee" label="Open records of people who are not active go to" onChange={(openOwner) => onChange({ openOwner })} options={target.people.filter((person) => person.active).map((person) => ({ value: person.id, label: person.name }))} value={mapping.openOwner} />
  </div>;
}

function Check({ plan, mapping, target, onChange }: { plan: ReturnType<typeof planMigration>; mapping: MigrationMapping; target: MigrationTarget; onChange: (patch: Partial<MigrationMapping>) => void }) {
  const name = (key: string) => target.steps.find((step) => step.key === key)?.name ?? key;
  const of = (kind: string) => plan.issues.filter((issue) => issue.kind === kind); const orphans = of("orphan"); const endings = of("endings"); const others = [...of("date"), ...of("owner"), ...of("rule")];
  const kept = plan.records.reduce((sum, record) => sum + record.rows.length, 0);
  return <div className="space-y-4">
    {plan.blockers.map((text) => <Notice key={text} tone="danger">{text}</Notice>)}
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{([["Records", plan.records.length], ["Follow-ups", plan.entryCount], ["Won", plan.counts.won], ["Lost", plan.counts.lost], ["Open", plan.counts.open], ["Other endings", plan.counts.other], ["Rows on records", kept], ["Rows without a record", plan.leftovers.length]] as const).map(([label, value]) => <div className="rounded-lg border border-gold/15 p-2" key={label}><dt className="text-xs text-soft-grey">{label}</dt><dd className="text-sm font-semibold">{number(value)}</dd></div>)}</dl>
    <p className="text-sm">{number(kept + plan.leftovers.length)} of {number(plan.rowCount)} rows are accounted for.</p>
    {plan.counts.open ? <details className="rounded-xl border border-gold/15 p-3"><summary className="cursor-pointer text-sm font-semibold">Where open records continue</summary><ul className="mt-2 space-y-1 text-sm">{Object.entries(plan.counts.openByStep).sort((a, b) => b[1] - a[1]).map(([key, value]) => <li key={key}>{name(key)}: {number(value)}</li>)}</ul></details> : null}
    {plan.counts.open ? <label className="block max-w-sm"><span className="label">Overdue open records per employee and day</span><input className="field" max={200} min={1} onChange={(event) => onChange({ perDay: Math.max(1, Math.min(200, Number(event.target.value) || 1)) })} type="number" value={mapping.perDay} /></label> : null}
    {orphans.length ? <section className="space-y-2 rounded-xl border border-gold/15 p-3"><h3 className="text-sm font-semibold">Follow-ups whose record is not in the records sheet ({number(orphans.length)})</h3>
      <Pick empty="Choose" label="These references" onChange={(value) => onChange({ orphans: value as MigrationMapping["orphans"] })} options={[{ value: "create", label: "Import as records, from their follow-ups" }, { value: "keep", label: "Do not import; keep their rows with this migration" }]} value={mapping.orphans} />
      <ul className="max-h-48 space-y-1 overflow-auto text-xs text-soft-grey">{orphans.map((issue) => <li className="break-words" key={issue.key}>{issue.text}</li>)}</ul></section> : null}
    {endings.length ? <section className="space-y-2 rounded-xl border border-gold/15 p-3"><h3 className="text-sm font-semibold">Records with two different endings ({number(endings.length)})</h3>
      <ul className="space-y-2">{endings.map((issue) => <li className="grid items-end gap-2 sm:grid-cols-[1fr_14rem]" key={issue.key}><p className="break-words text-xs">{issue.text}</p><Pick empty="The newest entry decides" label="Ending" onChange={(end) => { const next = { ...mapping.endings }; if (end) next[issue.key] = end; else delete next[issue.key]; onChange({ endings: next }); }} options={(issue.options ?? []).map((key) => ({ value: key, label: name(key) }))} value={mapping.endings[issue.key] ?? ""} /></li>)}</ul></section> : null}
    {others.length ? <details className="rounded-xl border border-gold/15 p-3"><summary className="cursor-pointer text-sm font-semibold">Also check ({number(others.length)})</summary><ul className="mt-2 space-y-1 text-xs">{others.slice(0, 200).map((issue) => <li className="break-words" key={issue.kind + issue.key}>{issue.text}</li>)}</ul></details> : null}
    {plan.leftovers.length ? <details className="rounded-xl border border-gold/15 p-3"><summary className="cursor-pointer text-sm font-semibold">Rows without a record ({number(plan.leftovers.length)})</summary><ul className="mt-2 space-y-1 text-xs">{plan.leftovers.slice(0, 200).map((item) => <li className="break-words" key={`${item.row.sheet}-${item.row.row}`}>{item.row.sheet}, row {item.row.row}: {item.reason}</li>)}</ul></details> : null}
  </div>;
}

function Result({ batch, busy, onRun, onPause, onRetry, onBack, onOpenRun }: { batch: FmsMigrationBatch; busy: string; onRun: () => void; onPause: () => void; onRetry: () => void; onBack: () => void; onOpenRun: (id: string) => void }) {
  const [filter, setFilter] = useState(""); const [offset, setOffset] = useState(0); const [items, setItems] = useState<FmsMigrationItem[] | null>(null);
  const waiting = (batch.counts.new ?? 0) + (batch.counts.update ?? 0); const handled = batch.records - waiting; const running = Boolean(busy);
  const settled = `${batch.status}:${waiting}`;
  useEffect(() => {
    if (running) return;
    let active = true; setItems(null);
    getFmsMigration(batch.id, filter, offset).then((next) => { if (active) setItems(next.items); }, () => { if (active) setItems([]); });
    return () => { active = false; };
  }, [batch.id, filter, offset, running, settled]);
  const totals = { ...batch.counts, ...(batch.leftovers ? { leftovers: batch.leftovers } : {}) };
  return <div className="space-y-4">
    {running ? null : <Button onClick={onBack} variant="ghost">Back</Button>}
    <p className="text-sm"><strong>{batch.fileName}</strong> · {number(batch.records)} records · {number(batch.rows)} rows</p>
    {batch.status === "done" ? <Notice tone={batch.counts.failed ? "danger" : "success"}>{batch.counts.failed ? `${number(batch.counts.failed)} records could not be imported.` : "The migration is finished."}</Notice> : null}
    {batch.status === "undone" ? <Notice>This migration was undone.</Notice> : null}
    {running ? <div aria-label="Import progress" aria-valuemax={batch.records} aria-valuemin={0} aria-valuenow={handled} className="h-2 overflow-hidden rounded-full bg-gold/15" role="progressbar"><div className="h-full bg-gold" style={{ width: `${batch.records ? handled / batch.records * 100 : 0}%` }} /></div> : null}
    {running ? <p className="text-sm" role="status">{busy} {number(handled)} of {number(batch.records)}. Keep this window open.</p> : null}
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{Object.entries(totals).map(([status, value]) => <button aria-pressed={filter === status} className={`min-h-11 rounded-lg border p-2 text-left ${filter === status ? "border-gold bg-gold/10" : "border-gold/15"}`} key={status} onClick={() => { setFilter(filter === status ? "" : status); setOffset(0); }} type="button"><span className="block text-xs text-soft-grey">{STATUS[status] ?? status}</span><span className="block text-sm font-semibold">{number(value)}</span></button>)}</div>
    <div className="flex flex-wrap gap-2">
      {["ready", "running"].includes(batch.status) && waiting && !running ? <Button onClick={onRun}>{batch.status === "running" ? `Continue: ${number(waiting)} left` : `Import ${number(waiting)} records`}</Button> : null}
      {running && batch.status === "running" ? <Button onClick={onPause} variant="secondary">Stop for now</Button> : null}
      {batch.status === "done" && batch.counts.failed ? <Button disabled={running} onClick={onRetry} variant="secondary">Try the failed ones again</Button> : null}
    </div>
    {running ? null : items ? <ul className="space-y-2">{items.map((item, index) => <li className="rounded-xl border border-gold/15 p-3 text-sm" key={item.key || index}>
      {item.row ? <p className="break-words text-xs"><strong>{item.row.sheet}, row {item.row.row}</strong> · {item.detail} · {item.row.cells.map((cell) => `${cell.label}: ${cell.value}`).join(", ")}</p>
        : <p className="break-words"><strong>{item.key}</strong> · {STATUS[item.status] ?? item.status}{item.detail ? `: ${item.detail}` : ""}{item.instanceId ? <> <button className="underline" onClick={() => onOpenRun(item.instanceId)} type="button">Open</button></> : null}</p>}
    </li>)}</ul> : <p className="text-sm text-soft-grey" role="status">Loading…</p>}
    {running ? null : <div className="flex justify-between"><Button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))} variant="ghost">Previous page</Button><Button disabled={offset + 50 >= (filter ? totals[filter as keyof typeof totals] ?? 0 : batch.records)} onClick={() => setOffset(offset + 50)} variant="ghost">Next page</Button></div>}
  </div>;
}

function Past({ batches, onOpen, onUndone }: { batches: readonly FmsMigrationBatch[] | undefined; onOpen: (batch: FmsMigrationBatch) => void; onUndone: () => void }) {
  const [undo, setUndo] = useState(""); const [word, setWord] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const remove = async (id: string) => {
    setBusy(true); setNote("");
    try { let removed = 0; for (;;) { const next = await undoFmsMigration(id, word); removed += next.removed; if (!next.remaining || !next.removed) { setNote(`${number(removed)} records were taken back.${next.kept ? ` ${number(next.kept)} stay, because somebody worked on them.` : ""}`); break; } } setUndo(""); setWord(""); onUndone(); }
    catch (caught) { setNote(message(caught)); } finally { setBusy(false); }
  };
  if (!batches) return <p className="text-sm text-soft-grey" role="status">Loading…</p>;
  return <section className="space-y-2">{note ? <Notice>{note}</Notice> : null}{batches.length ? <h3 className="text-sm font-semibold">Earlier migrations</h3> : null}
    <ul className="space-y-2">{batches.map((batch) => <li className="space-y-2 rounded-xl border border-gold/15 p-3" key={batch.id}>
      <p className="break-words text-sm font-semibold">{batch.fileName}</p>
      <p className="text-xs text-soft-grey">{formatKolkataDateTime(batch.createdAt)} · {batch.uploader} · {number((batch.counts.imported ?? 0) + (batch.counts.updated ?? 0))} imported{batch.counts.failed ? ` · ${number(batch.counts.failed)} failed` : ""}{batch.status === "undone" ? " · undone" : batch.status === "ready" ? " · not imported yet" : batch.status === "running" ? " · not finished" : ""}</p>
      <div className="flex flex-wrap gap-2"><Button onClick={() => onOpen(batch)} variant="secondary">{batch.status === "running" ? "Continue" : "Open"}</Button>{["running", "done"].includes(batch.status) ? <Button onClick={() => { setUndo(undo === batch.id ? "" : batch.id); setWord(""); }} variant="ghost">Undo</Button> : null}</div>
      {undo === batch.id ? <div className="flex flex-wrap items-end gap-2"><label className="block"><span className="label">This deletes the imported records nobody has worked on. Type UNDO</span><input className="field" onChange={(event) => setWord(event.target.value)} value={word} /></label><Button disabled={word !== "UNDO" || busy} onClick={() => void remove(batch.id)} variant="danger">{busy ? "Undoing…" : "Undo this migration"}</Button></div> : null}
    </li>)}</ul></section>;
}
