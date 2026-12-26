import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "@/components/icons";
import { FMS_UPLOAD_FIELD_TYPES, FMS_UPLOAD_MAPPINGS, normalizeFmsUploadHeader, validateFmsStatusMoves, validateFmsUploadSchema, type FmsStageDefinition, type FmsUploadField, type FmsUploadSchema } from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { FmsStatusMovesEditor } from "./FmsStatusMovesEditor";
import { detectUploadHeader, readFmsUploadFile, uploadHeaders, type UploadSheet } from "./uploadFile";

export const uploadFieldLabels = {
  text: "Text", identifier: "Identifier", number: "Whole number", decimal: "Decimal", phone: "Phone number",
  date: "Date", datetime: "Date and time", boolean: "Yes / No",
};

const mappingLabels = {
  titleField: "Record title", branchField: "Branch code or ID", departmentField: "Department code or ID",
  assigneeField: "First assignee employee code or ID", dueField: "First deadline",
};

function newField(label = ""): FmsUploadField {
  return { id: crypto.randomUUID(), label, aliases: [], type: "text", required: false, unique: false, visible: true };
}

export function FmsUploadFilePicker({ disabled, schema, onSelect }: {
  disabled?: boolean;
  schema?: FmsUploadSchema;
  onSelect: (sheet: UploadSheet | null, header: number, fileName: string) => void;
}) {
  const [sheets, setSheets] = useState<UploadSheet[]>([]);
  const [fileName, setFileName] = useState("");
  const [selected, setSelected] = useState(0);
  const [header, setHeader] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const read = async (file: File) => {
    onSelect(null, 0, "");
    setError(""); setSheets([]); setLoading(true);
    try {
      const next = await readFmsUploadFile(file);
      const sheet = next[0];
      if (!sheet) throw new Error("The workbook has no worksheets.");
      const index = detectUploadHeader(sheet,schema);
      setSheets(next); setFileName(file.name); setSelected(0); setHeader(index);
      onSelect(sheet, index, file.name);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read the spreadsheet.");
    } finally {
      setLoading(false);
    }
  };
  const sheet = sheets[selected];
  return <div className="space-y-2">
    <label className="block"><span className="label">Excel or CSV file</span><input accept=".csv,.xlsx" className="field" disabled={disabled || loading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void read(file); }} type="file" /></label>
    {loading ? <p role="status" className="text-sm text-soft-grey">Reading spreadsheet…</p> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {sheet ? <div className="grid gap-2 sm:grid-cols-2">
      {sheets.length > 1 ? <label><span className="label">Worksheet</span><select className="field" disabled={disabled} value={selected} onChange={event => {
        const index = Number(event.target.value); const next = sheets[index]; if (!next) return;
        const head = detectUploadHeader(next,schema);
        setSelected(index); setHeader(head); onSelect(next, head, fileName);
      }}>{sheets.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}</select></label> : null}
      <label><span className="label">Header row</span><input className="field" disabled={disabled} max={Math.max(sheet.rows.length, 1)} min={1} type="number" value={header + 1} onChange={event => {
        const value = Number(event.target.value) - 1;
        if (!Number.isInteger(value) || value < 0 || value >= sheet.rows.length) return;
        setHeader(value); onSelect(sheet, value, fileName);
      }} /></label>
    </div> : null}
  </div>;
}

export function FmsUploadSchemaEditor({ schema, stages = [], onChange }: { schema: FmsUploadSchema; stages?: readonly FmsStageDefinition[]; onChange: (schema: FmsUploadSchema) => void }) {
  const [sample, setSample] = useState<UploadSheet | null>(null);
  const [header, setHeader] = useState(0);
  const fields = schema.fields;
  const headers = sample ? uploadHeaders(sample, header) : [];
  const detected = headers.filter((label, index) => label.trim() && headers.findIndex(value => normalizeFmsUploadHeader(value) === normalizeFmsUploadHeader(label)) === index);
  const patch = (id: string, update: Partial<FmsUploadField>) => onChange({ ...schema, fields: fields.map(field => field.id === id ? { ...field, ...update } : field) });
  const move = (index: number, by: number) => {
    const reordered = [...fields]; const current = reordered[index]; const other = reordered[index + by];
    if (!current || !other) return;
    reordered[index] = other; reordered[index + by] = current;
    onChange({ ...schema, fields: reordered });
  };
  return <section className="space-y-3 rounded-2xl border border-gold/20 p-3 sm:p-4">
    <h4 className="font-semibold text-white">Upload schema</h4>
    <details className="space-y-3">
      <summary className="min-h-10 cursor-pointer text-sm font-medium text-gold-secondary">Upload sample file</summary>
      <FmsUploadFilePicker onSelect={(sheet, row) => { setSample(sheet); setHeader(row); }} />
      {sample ? <div className="space-y-2"><p className="text-sm break-words">{detected.join(" · ") || "No headers found on this row."}</p>
        {sample.rows.slice(header + 1, header + 4).map((row, index) => <p className="break-words text-xs text-soft-grey" key={index}>{row.map(value => value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value : "").join(" · ")}</p>)}
        <Button disabled={!detected.length} onClick={() => {
          const existing = new Set(fields.flatMap(field => [field.label,...field.aliases]).map(normalizeFmsUploadHeader));
          onChange({ ...schema, fields: [...fields, ...detected.filter(label => !existing.has(normalizeFmsUploadHeader(label))).map(newField)].slice(0,100) });
        }} variant="secondary">Add detected headers</Button></div> : null}
    </details>
    <ol className="space-y-2">{fields.map((field, index) => <li className="space-y-2 rounded-xl border border-gold/15 p-3" key={field.id}>
      <div className="grid gap-2 sm:grid-cols-2">
        <label><span className="label">Header Name</span><input className="field" maxLength={120} value={field.label} onChange={event => patch(field.id, { label: event.target.value })} /></label>
        <label><span className="label">Data Type</span><select className="field" value={field.type} onChange={event => {
          const type = FMS_UPLOAD_FIELD_TYPES.find(type => type === event.target.value);
          if (type) patch(field.id, { type, ...(type === "phone" ? { condition: false, prefillKey: undefined } : {}) });
        }}>{FMS_UPLOAD_FIELD_TYPES.map(type => <option key={type} value={type}>{uploadFieldLabels[type]}</option>)}</select></label>
      </div>
      <label className="block"><span className="label">Aliases (one per line)</span><textarea className="field" defaultValue={field.aliases.join("\n")} onBlur={event => patch(field.id, { aliases: event.target.value.split("\n").map(value => value.trim()).filter(Boolean) })} rows={1} /></label>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <label className="flex min-h-10 items-center gap-2"><input checked={field.required} onChange={event => patch(field.id, { required: event.target.checked })} type="checkbox" />Required</label>
        <label className="flex min-h-10 items-center gap-2"><input checked={field.unique} onChange={event => patch(field.id, { unique: event.target.checked })} type="checkbox" />Unique Key</label>
        <label className="flex min-h-10 items-center gap-2"><input checked={field.visible} onChange={event => patch(field.id, { visible: event.target.checked, ...(event.target.checked ? {} : { condition: false, prefillKey: undefined }) })} type="checkbox" />Show to User</label>
        <label className="flex min-h-10 items-center gap-2"><input checked={field.condition ?? false} disabled={!field.visible || field.type === "phone"} onChange={event => patch(field.id, { condition: event.target.checked })} type="checkbox" />Use in conditions</label>
      </div>
      {field.visible && field.type !== "phone" ? <label className="block"><span className="label">Prefill form question key</span>
        <input className="field" maxLength={64} placeholder="Optional" value={field.prefillKey ?? ""} onChange={event => patch(field.id, { prefillKey: event.target.value || undefined })} />
      </label> : null}
      <div className="flex gap-1">
        <Button aria-label={"Move " + field.label + " up"} disabled={index===0} onClick={() => move(index,-1)} variant="ghost"><ArrowUp className="size-4" /></Button>
        <Button aria-label={"Move " + field.label + " down"} disabled={index===fields.length-1} onClick={() => move(index,1)} variant="ghost"><ArrowDown className="size-4" /></Button>
        <Button aria-label={"Remove " + field.label} onClick={() => {
          const next = { ...schema, fields: fields.filter(item => item.id !== field.id) };
          for (const mapping of FMS_UPLOAD_MAPPINGS) if (next[mapping] === field.id) delete next[mapping];
          if (next.statusField === field.id) { delete next.statusField; delete next.statusMoves; }
          onChange(next);
        }} variant="ghost"><Trash2 className="size-4" /></Button>
      </div>
    </li>)}</ol>
    <Button disabled={fields.length>=100} onClick={() => onChange({ ...schema, fields: [...fields,newField()] })} variant="secondary"><Plus className="size-4" />Add header</Button>
    <div className="grid gap-2 sm:grid-cols-2">{FMS_UPLOAD_MAPPINGS.map(mapping => <label key={mapping}><span className="label">{mappingLabels[mapping]}</span>
      <select className="field" onChange={event => onChange({ ...schema, [mapping]: event.target.value || undefined })} value={schema[mapping] ?? ""}>
        <option value="">Use workflow defaults</option>
        {fields.filter(field => mapping === "titleField" ? field.visible && field.type !== "phone" :
          mapping === "dueField" ? field.type === "date" || field.type === "datetime" : field.type === "text" || field.type === "identifier")
          .map(field => <option key={field.id} value={field.id}>{field.label || "Untitled header"}</option>)}
      </select></label>)}</div>
    {stages.length ? <FmsStatusMovesEditor onChange={onChange} schema={schema} stages={stages} /> : null}
    {[...new Set([...validateFmsUploadSchema(schema), ...(stages.length ? validateFmsStatusMoves(schema, stages) : [])])].map(error => <Notice key={error}>{error}</Notice>)}
  </section>;
}
