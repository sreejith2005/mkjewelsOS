import { useState, type ChangeEvent, type FormEvent } from "react";
import { FileUp } from "@/components/icons";
import {
  CALL_LIST_PURPOSES, callListPurposeLabel, parseCallUploadCsv,
  type CallList, type CallListPurpose, type CallOptions, type CallUploadFile, type CallUploadResult,
} from "@jewelos/core";
import { uploadCallList } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer, ErrorPanel, Segmented } from "@/features/customers/crmUi";

const MAX_BYTES = 5 * 1024 * 1024;

/** A file's text (FileReader works in every browser and older Android WebViews). */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsText(file);
  });
}

/**
 * Upload a calling list from a CSV (migration 0590): client name, number, offer and the person to call. Rows naming a
 * person go to that person; the rest are shared in turn among the people chosen here. Numbers that are not clients
 * yet become clients. Needs "Upload calling lists".
 */
export function CallUploadDrawer({ lists, options, onClose, onDone }: {
  lists: readonly CallList[]; options: CallOptions | null; onClose: () => void; onDone: (listId: string) => void;
}) {
  const open = lists.filter((list) => list.status !== "closed");
  const [fileName, setFileName] = useState("");
  const [file, setFile] = useState<CallUploadFile | null>(null);
  const [into, setInto] = useState<"new" | "existing">("new");
  const [listId, setListId] = useState(open[0]?.id ?? "");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState<CallListPurpose>("offer");
  const [spread, setSpread] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [result, setResult] = useState<CallUploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unassigned = file?.rows.filter((row) => !row.user.trim()).length ?? 0;

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    setResult(null); setError(null); setFile(null);
    if (!chosen) return;
    if (chosen.size > MAX_BYTES) { setError("Choose a file up to 5 MB."); return; }
    if (!/\.(csv|txt|tsv)$/i.test(chosen.name)) { setError("Choose a CSV file (in Excel: File > Save As > CSV)."); return; }
    setFileName(chosen.name);
    if (!name) setName(chosen.name.replace(/\.[^.]+$/, "").slice(0, 120));
    let read: CallUploadFile;
    try { read = parseCallUploadCsv(await readText(chosen)); } catch (caught) { setError(errorMessage(caught)); return; }
    setFile(read);
    if (read.problem) setError(read.problem);
  };
  const toggle = (id: string) => setSpread((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || file.problem || !file.rows.length) { setError("Choose a calling list file."); return; }
    if (into === "new" && !name.trim()) { setError("Give the list a name."); return; }
    if (into === "existing" && !listId) { setError("Choose the list."); return; }
    setError(null); setProgress([0, file.rows.length]);
    try {
      const done = await uploadCallList({
        list: into === "new" ? { name: name.trim(), purpose } : { id: listId }, fileName, rows: file.rows, spread: [...spread],
        onProgress: (count, total) => setProgress([count, total]),
      });
      setResult(done); setFile(null);
      onDone(done.list_id);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setProgress(null); }
  };

  return (
    <Drawer description="Client name, number, offer and the person to call" footer={<>
      <Button onClick={onClose} type="button" variant="ghost">Close</Button>
      <Button disabled={!!progress || !file || !!file.problem} form="call-upload" type="submit"><FileUp aria-hidden className="h-4 w-4" />
        {progress ? `Uploading ${progress[0]} of ${progress[1]}…` : file && !file.problem ? `Upload ${file.rows.length.toLocaleString("en-IN")} rows` : "Upload"}</Button>
    </>} onClose={onClose} title="Upload calling list">
      <form className="space-y-4" id="call-upload" onSubmit={(event) => void submit(event)}>
        <label className="block"><span className="label">CSV file</span>
          <input accept=".csv,.tsv,.txt,text/csv" className="field" data-autofocus onChange={(event) => void pick(event)} type="file" />
        </label>
        <p className="text-xs text-task-text-muted">Columns: Client Name, Number, Offer, Assigned To (any order). Only the number is needed. Assigned To takes the employee's name, code or email.</p>

        {file && !file.problem ? (
          <div className="rounded-lg border border-task-border p-3 text-sm" data-testid="call-upload-preview">
            <p className="font-semibold text-task-text">{file.rows.length.toLocaleString("en-IN")} rows in {fileName}</p>
            <p className="text-xs text-task-text-muted">
              {[`Number: ${file.columns.phone}`, file.columns.name ? `Name: ${file.columns.name}` : "No name column", file.columns.offer ? `Offer: ${file.columns.offer}` : "No offer column",
                file.columns.user ? `Person: ${file.columns.user}` : "No person column"].join(" · ")}
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-xs">
                <thead><tr className="text-left text-task-text-muted"><th className="py-1 font-semibold">Name</th><th className="py-1 font-semibold">Number</th><th className="py-1 font-semibold">Offer</th><th className="py-1 font-semibold">Person</th></tr></thead>
                <tbody className="divide-y divide-task-border">
                  {file.rows.slice(0, 5).map((row, index) => (
                    <tr key={index}><td className="py-1">{row.name || "—"}</td><td className="py-1 tabular-nums">{row.phone || "—"}</td><td className="py-1">{row.offer || "—"}</td><td className="py-1">{row.user || "Shared"}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <fieldset className="space-y-2">
          <legend className="label">Calling list</legend>
          {open.length ? <Segmented label="Calling list" onChange={setInto} options={[{ value: "new", label: "New list" }, { value: "existing", label: "Add to a list" }]} value={into} /> : null}
          {into === "new" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block"><span className="label">Name</span><input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Diwali offer calls" value={name} /></label>
              <label className="block"><span className="label">The calls are for</span>
                <select className="field" onChange={(event) => setPurpose(event.target.value as CallListPurpose)} value={purpose}>
                  {CALL_LIST_PURPOSES.map((item) => <option key={item} value={item}>{callListPurposeLabel(item)}</option>)}
                </select>
              </label>
            </div>
          ) : (
            <select aria-label="List" className="field" onChange={(event) => setListId(event.target.value)} value={listId}>
              {open.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
            </select>
          )}
        </fieldset>

        <fieldset>
          <legend className="label">Share rows with no person among{unassigned ? ` (${unassigned.toLocaleString("en-IN")} rows)` : ""}; nobody chosen: you</legend>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-task-border p-2">
            {(options?.staff ?? []).map((person) => (
              <label className="flex min-h-11 items-center gap-2 text-sm text-task-text sm:min-h-8" key={person.id}>
                <input checked={spread.has(person.id)} className="h-4 w-4" onChange={() => toggle(person.id)} type="checkbox" />{person.name}
              </label>
            ))}
          </div>
        </fieldset>

        {result ? (
          <div className="space-y-1 rounded-lg border border-task-border p-3 text-sm text-task-text" role="status" data-testid="call-upload-result">
            <p className="font-semibold">{result.added.toLocaleString("en-IN")} of {result.rows.toLocaleString("en-IN")} rows added to {result.list_code}</p>
            {result.new_clients ? <p className="text-task-text-muted">{result.new_clients.toLocaleString("en-IN")} new clients made</p> : null}
            {result.by_person.length ? <p className="text-task-text-muted">{result.by_person.map((item) => `${item.name}: ${item.count}`).join(" · ")}</p> : null}
            {result.problems.length ? (
              <details>
                <summary className="cursor-pointer text-task-text-muted">{result.skipped.toLocaleString("en-IN")} rows left out</summary>
                <ul className="mt-1 max-h-48 overflow-y-auto text-xs text-task-text-muted">
                  {result.problems.map((problem, index) => <li key={index}>Row {problem.row}: {problem.problem}{problem.value ? ` (${problem.value})` : ""}</li>)}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        {error ? <ErrorPanel message={error} /> : null}
      </form>
    </Drawer>
  );
}
