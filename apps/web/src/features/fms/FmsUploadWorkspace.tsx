import { useEffect, useMemo, useRef, useState } from "react";
import { ImportedFields } from "./FmsImportedFields";
import { type FmsUploadSchema, formatKolkataDateTime } from "@jewelos/core";
import { appendFmsUpload, beginFmsUpload, confirmFmsUpload, getFmsUploadBatch, getFmsUploadClientMatches, listFmsUploadBatches, listFmsUploadRecords, prepareFmsUpload, retryFmsUpload } from "@jewelos/data/fms/upload";
import { Button, Modal, Notice } from "@/components/ui";
import { FmsUploadFilePicker } from "./FmsUploadSchemaEditor";
import { uploadHeaders, uploadRows, type UploadSheet } from "./uploadFile";
import type { FmsFlowRow } from "./api";

export type UploadView = "upload" | "history" | "records";
const labels = {
  new: "Valid new records", existing: "Previously imported", changed: "Existing Record – Data Changed",
  duplicate: "Duplicate rows in file", conflict: "Conflicting rows", invalid: "Invalid records",
  missing_key: "Missing unique key", out_of_scope: "Out of scope", blank: "Ignored blank rows",
  update: "Running orders to update", skipped: "Already finished",
  started: "Workflows started", updated: "Updated", check: "Status to check", failed: "Requires review",
};
const stateLabel = (status: string) => labels[status as keyof typeof labels] ?? status.replaceAll("_", " ");
const message = (error: unknown) => error instanceof Error ? error.message : "The upload request could not be completed.";

export function downloadFmsUploadTemplate(schema: FmsUploadSchema) {
  const csv = schema.fields.map(field => '"' + field.label.replaceAll('"', '""') + '"').join(",");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv, "\r\n"], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "workflow-upload-template.csv"; link.click();
  URL.revokeObjectURL(url);
}

/** Each total shows its own rows below; pressed again, all of them. */
function Totals({ counts, selected, onSelect }: { counts: Record<string, number>; selected: string; onSelect: (status: string) => void }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
    {Object.entries(counts).map(([status, number]) => <button aria-pressed={selected === status} className={"min-h-11 rounded-lg border p-2 text-left disabled:cursor-default " + (selected === status ? "border-gold bg-gold/10" : "border-gold/15 enabled:hover:border-gold/50")}
      disabled={!number && selected !== status} key={status} onClick={() => onSelect(selected === status ? "" : status)} type="button">
      <span className="block text-xs text-soft-grey">{stateLabel(status)}</span><span className="block text-sm font-semibold">{number.toLocaleString()}</span>
    </button>)}
  </div>;
}
function Pagination({ offset, pageSize, hasMore, change }: { offset: number; pageSize: number; hasMore: boolean; change: (offset: number) => void }) {
  return <div className="flex justify-between">
    <Button disabled={offset===0} onClick={() => change(Math.max(0,offset-pageSize))} variant="ghost">Previous page</Button>
    <Button disabled={!hasMore} onClick={() => change(offset+pageSize)} variant="ghost">Next page</Button>
  </div>;
}

export function FmsUploadWorkspace({ flow, schema, view, onClose, onOpenRun }: {
  flow: FmsFlowRow; schema: FmsUploadSchema; view: UploadView; onClose: () => void; onOpenRun: (id: string) => void;
}) {
  const [file, setFile] = useState<{ sheet: UploadSheet; header: number; name: string } | null>(null);
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [resumeDraft, setResumeDraft] = useState("");
  const [batchId, setBatchId] = useState("");
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof getFmsUploadBatch>> | null>(null);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof listFmsUploadBatches>> | null>(null);
  const [records, setRecords] = useState<Awaited<ReturnType<typeof listFmsUploadRecords>> | null>(null);
  const attempt = useRef<string | null>(null);
  // Which orders belong to clients (0636): beside the results, never in their way.
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof getFmsUploadClientMatches>>>(null);
  const hasPhones = schema.fields.some(field => field.type === "phone");
  const settled = batch?.status;
  useEffect(() => {
    setMatches(null);
    if (!batchId || !hasPhones || !settled || settled === "queued" || settled === "draft") return;
    let active = true;
    getFmsUploadClientMatches(batchId).then(next => { if (active) setMatches(next); }, () => undefined);
    return () => { active = false; };
  }, [batchId, hasPhones, settled]);

  const mapping = useMemo(() => {
    if (!file) return null;
    try { return { mapped: uploadRows(file.sheet, file.header, schema, overrides), error: "" }; }
    catch (error) { return { mapped: null, error: message(error) }; }
  }, [file, schema, overrides]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setOffset(0); setQuery(search.trim()); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        if (batchId) {
          const next = await getFmsUploadBatch(batchId,filter,offset);
          if (active) {
            setBatch(next);
            if (next.status === "queued") timer = window.setTimeout(() => void refresh(), 2000);
          }
        } else if (view === "history") {
          const next = await listFmsUploadBatches(flow.id,offset);
          if (active) setHistory(next);
        } else if (view === "records") {
          const next = await listFmsUploadRecords(flow.id,query,filter,offset);
          if (active) setRecords(next);
        }
      } catch (caught) { if (active) setError(message(caught)); }
    };
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [batchId, filter, flow.id, offset, query, reload, view]);

  const changeFilter = (value: string) => { setFilter(value); setOffset(0); };
  const chooseBatch = (id: string) => { setBatch(null); setBatchId(id); changeFilter(""); };
  const reset = () => { chooseBatch(""); setResumeDraft(""); setFile(null); setOverrides({}); attempt.current = null; setReload(value => value+1); };
  const action = async (work: () => Promise<unknown>) => {
    setError(""); setWaiting(true);
    try { await work(); setReload(value => value+1); }
    catch (caught) { setError(message(caught)); }
    finally { setWaiting(false); setProgress(""); }
  };
  const preview = () => action(async () => {
    if (!file || !mapping?.mapped || mapping.mapped.errors.length) return;
    const id = attempt.current ?? crypto.randomUUID();
    attempt.current = id;
    await beginFmsUpload(flow.id,id,file.name,mapping.mapped.count);
    for (const chunk of mapping.mapped.chunks()) {
      await appendFmsUpload(id,chunk.first,chunk.rows);
      setProgress("Checking rows " + Math.min(chunk.first + chunk.rows.length - 1,mapping.mapped.count).toLocaleString() + " of " + mapping.mapped.count.toLocaleString());
    }
    await prepareFmsUpload(id);
    chooseBatch(id);
  });

  const headers = file ? uploadHeaders(file.sheet,file.header) : [];
  return <Modal onClose={waiting ? () => undefined : onClose} title={(view === "history" ? "Upload History" : view === "records" ? "View Imported Records" : "Upload Data") + " · " + flow.name} wide>
    <div className="space-y-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {batchId ? batch ? <>
        {view !== "upload" ? <Button onClick={reset} variant="ghost">Back to {view === "history" ? "upload history" : "imported records"}</Button> : null}
        <p className="text-sm"><strong>{batch.total.toLocaleString()} rows</strong> · <span className="capitalize">{batch.status}</span>{batch.status === "queued" ? ` · ${(batch.total - (batch.counts.new ?? 0) - (batch.counts.update ?? 0)).toLocaleString()} done` : ""}</p>
        <Totals onSelect={changeFilter} selected={filter} counts={batch.status === "preview" ? Object.fromEntries(Object.keys(labels).slice(0,11).filter(key => schema.statusField || !["update", "skipped"].includes(key)).map(key => [key,batch.counts[key] ?? 0])) : batch.counts} />
        {batch.status === "preview" ? <p className="text-sm">{batch.counts.new ? batch.counts.new.toLocaleString() + (batch.counts.new === 1 ? " new workflow is expected to start." : " new workflows are expected to start.") : "No new records found."}{batch.counts.update ? " " + batch.counts.update.toLocaleString() + (batch.counts.update === 1 ? " running workflow will be updated." : " running workflows will be updated.") : ""}</p> : null}
        {matches?.withPhone ? <p className="text-sm">{matches.clients.toLocaleString()} of {matches.withPhone.toLocaleString()} phone numbers are clients. Their orders show in Client 360.{matches.withoutPhone ? ` ${matches.withoutPhone.toLocaleString()} without a phone number.` : ""}</p> : null}
        {batch.status === "queued" ? <Notice>Processing continues after you close this window.</Notice> : null}
        {batch.status === "paused" ? <Notice>Processing is paused because this workflow version is inactive.</Notice> : null}
        {batch.status === "done" && (batch.counts.started || batch.counts.updated) ? <Notice>{schema.statusField ? "Upload finished." : "New records imported successfully."}</Notice> : null}
        {batch.status === "done" && batch.counts.check ? <Notice tone="danger">{batch.counts.check.toLocaleString()} {batch.counts.check === 1 ? "record has a status that does not fit its step." : "records have a status that does not fit their step."} <button className="underline" onClick={() => changeFilter("check")} type="button">Show</button></Notice> : null}
        {batch.counts.existing || batch.counts.changed ? <p className="text-xs text-soft-grey">Existing records skipped. No data overwritten.</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={waiting} onClick={() => setReload(value => value+1)} variant="secondary">Refresh results</Button>
          {batch.status === "preview" && batch.mayWrite ? <Button disabled={waiting} onClick={() => void action(() => confirmFmsUpload(batchId))}>{schema.statusField ? "Import & Update" : "Import & Start New Workflows"}</Button> : null}
          {batch.status === "done" && batch.mayWrite && batch.counts.failed ? <Button disabled={waiting} onClick={() => void action(() => retryFmsUpload(batchId))}>Retry failed rows</Button> : null}
        </div>
        <label className="block"><span className="label">Row status</span><select className="field" value={filter} onChange={event => changeFilter(event.target.value)}><option value="">All rows</option>
          {Object.entries(labels).map(([status,label]) => <option key={status} value={status}>{label}</option>)}</select></label>
        <ul className="space-y-2">{batch.rows.map(row => <li className="space-y-2 rounded-xl border border-gold/15 p-3" key={row.row}>
          <p className="break-words text-sm"><strong>Data row {row.row}</strong> · {stateLabel(row.status)}{row.reference ? " · " + row.reference : ""}</p>
          {row.detail ? <p className="text-xs text-soft-grey">{row.detail}</p> : null}
          <ImportedFields fields={row.values} />
        </li>)}</ul>
        {!batch.rows.length ? <p className="text-sm text-soft-grey">No rows here.</p> : null}
        <Pagination offset={offset} pageSize={50} hasMore={(filter ? batch.counts[filter] ?? 0 : batch.total)>offset+50} change={setOffset} />
      </> : <p role="status">Loading upload results…</p> : view === "upload" || resumeDraft ? <>
        {resumeDraft ? <><Button onClick={reset} variant="ghost">Back to upload history</Button><Notice>Reselect the original file to resume preparing this upload.</Notice></> : null}
        <FmsUploadFilePicker schema={schema} disabled={waiting} onSelect={(sheet, header, name) => {
          attempt.current = resumeDraft || null; setOverrides({}); setError(""); setFile(sheet ? { sheet, header, name } : null);
        }} />
        {mapping?.error ? <Notice tone="danger">{mapping.error}</Notice> : null}
        {mapping?.mapped ? <>
          {mapping.mapped.extras.length ? <Notice>Ignored columns: {mapping.mapped.extras.join(", ")}</Notice> : null}
          {mapping.mapped.errors.map(error => <Notice key={error} tone="danger">{error}</Notice>)}
          {mapping.mapped.errors.length ? <details className="space-y-2" open>
            <summary className="cursor-pointer text-sm font-semibold">Resolve column matches</summary>
            <div className="grid gap-2 sm:grid-cols-2">{schema.fields.map(field => <label key={field.id}><span className="label">{field.label}</span>
              <select className="field" disabled={waiting} value={overrides[field.id] ?? mapping.mapped?.columns[field.id] ?? ""} onChange={event => {
                const next = { ...overrides }; attempt.current = resumeDraft || null;
                if (event.target.value === "") delete next[field.id]; else next[field.id] = Number(event.target.value);
                setOverrides(next);
              }}><option value="">Match automatically</option>{headers.map((header,index) => <option key={index} value={index}>{index+1}. {header || "Blank header"}</option>)}</select></label>)}</div>
          </details> : null}
          <Button disabled={waiting || !!mapping.mapped.errors.length} onClick={() => void preview()}>Review upload</Button>
        </> : null}
        {progress ? <p className="text-sm" role="status">{progress}</p> : null}
      </> : view === "history" ? <>
        {history ? <ul className="space-y-2">{history.map(row => <li className="rounded-xl border border-gold/15 p-3" key={row.id}>
          <button className="min-h-11 w-full break-words text-left text-sm font-semibold" onClick={() => { if (row.status === "draft") setResumeDraft(row.id); else chooseBatch(row.id); }}>{row.name}</button>
          <p className="text-xs text-soft-grey">{formatKolkataDateTime(row.createdAt)} · {row.uploader} · v{row.version} · {row.total.toLocaleString()} rows · {row.status}</p>
          <p className="text-xs text-soft-grey">{row.counts.started ?? 0} started · {row.counts.failed ?? 0} failed</p>
        </li>)}</ul> : <p role="status">Loading upload history…</p>}
        {history?.length === 0 ? <Notice>No uploads yet.</Notice> : null}
        <Pagination offset={offset} pageSize={20} hasMore={history?.length === 20} change={setOffset} />
      </> : <>
        <div className="grid gap-2 sm:grid-cols-2">
          <label><span className="label">Search by reference or title</span><input className="field" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <label><span className="label">Workflow status</span><select className="field" value={filter} onChange={event => changeFilter(event.target.value)}><option value="">All statuses</option>
            {["active","completed","cancelled","on_hold","overdue"].map(status => <option key={status} value={status}>{stateLabel(status)}</option>)}
          </select></label>
        </div>
        {records ? <><Totals counts={records.counts} onSelect={changeFilter} selected={filter} /><ul className="space-y-2">{records.records.map(row => <li className="space-y-2 rounded-xl border border-gold/15 p-3" key={row.id}>
          <p className="break-words text-sm"><strong>{row.title}</strong> · {row.reference} · {stateLabel(row.status)}</p>
          <p className="text-xs text-soft-grey">{[row.stage,row.assignee,row.due ? "Due " + formatKolkataDateTime(row.due) : "", "Imported " + formatKolkataDateTime(row.importedAt)].filter(Boolean).join(" · ")}</p>
          <ImportedFields fields={row.values} />
          <div className="flex flex-wrap gap-2"><Button onClick={() => onOpenRun(row.id)} variant="secondary">View Workflow</Button><Button onClick={() => chooseBatch(row.batchId)} variant="ghost">Upload Batch</Button></div>
        </li>)}</ul></> : <p role="status">Loading imported records…</p>}
        {records?.records.length === 0 ? <Notice>No imported records match this view.</Notice> : null}
        <Pagination offset={offset} pageSize={50} hasMore={records?.records.length === 50} change={setOffset} />
      </>}
    </div>
  </Modal>;
}
