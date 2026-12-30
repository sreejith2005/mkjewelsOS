import { PageTitle } from "@/components/shell/sectionChrome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, Upload } from "@/components/icons";
import {
  chunkTaskImportRows,
  createDefaultTaskImportTimingPresets,
  isTaskImportDraftSourceFormat,
  kolkataDateKey,
  partitionTaskImportRows,
  type TaskImportDraftRow,
  type TaskImportTimingPresetKey,
  type TaskImportTimingPresets,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import {
  beginCurrentSheetTaskImport, commitCurrentSheetTaskImportChunk, loadTaskImportBatches,
  loadTaskImportIdentityCandidates, reconcileTaskImportAssignments, saveTaskImportIdentityAlias, submitTaskBulkImport, validateTaskBulkImport,
  type TaskImportBatch, type TaskImportIdentityCandidate, type TaskImportValidation,
} from "@/features/tasks/import/api";
import { runTaskImportChunks } from "@/features/tasks/import/chunkRunner";
import { createCorrectionReportCsv } from "@/features/tasks/import/correctionReport";
import { applyIdentityMappings } from "@/features/tasks/import/identityMappings";
import { ImportReadinessSummary } from "@/features/tasks/import/ImportReadinessSummary";
import { IdentityConfirmationPanel } from "@/features/tasks/import/IdentityConfirmationPanel";
import { taskImportOutcomeMessage } from "@/features/tasks/import/outcomeMessage";
import { TimingPresetFields } from "@/features/tasks/import/TimingPresetFields";
import { hashTaskImportPayload, parseTaskImportFile, type TaskBulkImportIssue, type TaskBulkImportPayload } from "@/features/tasks/import/workbook";
import { pushPage } from "@/lib/backStack";

function downloadBlob(contents: BlobPart, name: string, type: string) { const url=URL.createObjectURL(new Blob([contents],{type})); const anchor=document.createElement("a"); anchor.href=url; anchor.download=name; anchor.click(); URL.revokeObjectURL(url); }
async function hashRows(rows: readonly unknown[]) { const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(rows))); return [...new Uint8Array(digest)].map((item)=>item.toString(16).padStart(2,"0")).join(""); }
function navigate(path: string) { pushPage(path); window.dispatchEvent(new PopStateEvent("popstate")); }

/** Columns a sheet may leave empty when it is uploaded for one person: everything is for them. */
const PERSON_FIELDS = new Set(["BRANCH NAME", "DEPARTMENT"]);

/** With `person` (Task Control > Assigned) every row of the sheet is for them, whatever name it has. */
export function TaskBulkImportPage({ onBack, person }: { onBack?: () => void; person?: Readonly<{ id: string; name: string; branch: string | null; department: string | null }> }) {
  const [payload,setPayload]=useState<TaskBulkImportPayload|null>(null);
  const [sourceFile,setSourceFile]=useState<File|null>(null);
  const [sheetRows,setDraftRows]=useState<readonly TaskImportDraftRow[]>([]);
  const [candidates,setCandidates]=useState<TaskImportIdentityCandidate[]|null>(null);
  const [sheetIssues,setIssues]=useState<readonly TaskBulkImportIssue[]>([]);
  const [fileLabel,setFileLabel]=useState("");
  const [startDate,setStartDate]=useState(()=>kolkataDateKey(new Date()));
  const [timingPresets,setTimingPresets]=useState<TaskImportTimingPresets>(createDefaultTaskImportTimingPresets);
  const [requiredTimingPresets,setRequiredTimingPresets]=useState<readonly TaskImportTimingPresetKey[]>([]);
  const [error,setError]=useState<string|null>(null);
  const [validation,setValidation]=useState<TaskImportValidation|null>(null);
  const [history,setHistory]=useState<TaskImportBatch[]>([]);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState(0);
  const [result,setResult]=useState<{tone:"success"|"danger";text:string}|null>(null);
  const parseRequestId=useRef(0);
  const refreshHistory=useCallback(async()=>{try{setHistory(await loadTaskImportBatches());}catch(caught){setError(caught instanceof Error?caught.message:"Unable to load import history");}},[]);
  useEffect(()=>{void refreshHistory();void loadTaskImportIdentityCandidates().then(setCandidates).catch((caught)=>setError(caught instanceof Error?caught.message:"Unable to load employee names"));},[refreshHistory]);

  const candidate=person?candidates?.find((item)=>item.id===person.id):undefined;
  const email=candidate?.email;
  const draftRows=useMemo(()=>person&&email?sheetRows.map((row)=>({...row,assignee_email:email,assignee_name:person.name,assignment_status:"assigned" as const,branch:person.branch??row.branch,department:person.department??row.department})):sheetRows,[email,person,sheetRows]);
  const issues=useMemo(()=>person?sheetIssues.filter((item)=>!PERSON_FIELDS.has(item.field)):sheetIssues,[person,sheetIssues]);
  const eligibility=useMemo(()=>partitionTaskImportRows(draftRows,issues),[draftRows,issues]);
  const mapped=useMemo(()=>applyIdentityMappings(eligibility.readyRows,candidates??[]),[eligibility.readyRows,candidates]);
  const readyRows=candidates?mapped.rows:[];
  const assigned=mapped.rows.filter((row)=>row.assignment_status==="assigned").length;
  const assigningLeft=mapped.rows.length-assigned;
  const unresolvedNamed=mapped.unresolvedAssignees.reduce((total,item)=>total+item.source_rows.length,0);
  const recurring=mapped.rows.filter((row)=>row.destination==="recurring_todo").length;
  const importLabel=readyRows.length===draftRows.length?`Import all ${readyRows.length} record${readyRows.length===1?"":"s"}`:`Import ${readyRows.length} valid record${readyRows.length===1?"":"s"}`;
  const blockedReminder=eligibility.blockedRows.length?` ${eligibility.blockedRows.length.toLocaleString("en-IN")} source row${eligibility.blockedRows.length===1?" remains":"s remain"} blocked for correction.`:"";
  const issueGroups=useMemo(()=>{
    const groups=new Map<string,{field:string;reason:string;guidance:string;rows:number[]}>();
    for(const item of issues){const key=`${item.field}\u0000${item.reason}\u0000${item.guidance}`;const current=groups.get(key);if(current)current.rows.push(item.row);else groups.set(key,{field:item.field,reason:item.reason,guidance:item.guidance,rows:[item.row]});}
    return [...groups.values()];
  },[issues]);

  const download=async()=>{setBusy(true);setError(null);try{const {createTaskImportTemplateBytes}=await import("@/features/tasks/import/template");const bytes=await createTaskImportTemplateBytes();downloadBlob(bytes,"mk-jewels-task-bulk-import.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");}catch(caught){setError(caught instanceof Error?caught.message:"Unable to create the import format");}finally{setBusy(false);}};
  const parseSelectedFile=useCallback(async(file:File,selectedStartDate:string,presets:TaskImportTimingPresets,reset=false)=>{const requestId=++parseRequestId.current;setBusy(true);setError(null);if(reset){setResult(null);setValidation(null);setPayload(null);setDraftRows([]);setProgress(0);}try{const parsed=await parseTaskImportFile(file,{defaultStartsOn:selectedStartDate,timingPresets:presets});if(requestId!==parseRequestId.current)return;setFileLabel(file.name.replace(/[^A-Za-z0-9._ -]/g,"_"));setIssues(parsed.issues);setRequiredTimingPresets(parsed.requiredTimingPresets);if(isTaskImportDraftSourceFormat(parsed.sourceFormat)){setPayload(null);setDraftRows(parsed.draftRows);}else if(parsed.payload&&person){setDraftRows([]);setPayload(null);setError("Use the sheet from Download format for one person.");}else if(parsed.payload){setDraftRows([]);setPayload(parsed.payload);}else{setDraftRows([]);setPayload(null);setError(parsed.errors.join(" "));}}catch(caught){if(requestId===parseRequestId.current)setError(caught instanceof Error?caught.message:"Unable to read file");}finally{if(requestId===parseRequestId.current)setBusy(false);}},[person]);
  const upload=async(file?:File)=>{if(!file)return;const presets=createDefaultTaskImportTimingPresets();setSourceFile(file);setTimingPresets(presets);setRequiredTimingPresets([]);await parseSelectedFile(file,startDate,presets,true);};
  const changeStartDate=async(nextDate:string)=>{setStartDate(nextDate);if(sourceFile&&nextDate)await parseSelectedFile(sourceFile,nextDate,timingPresets);};
  const changeTimingPresets=(next:TaskImportTimingPresets)=>{setTimingPresets(next);if(sourceFile)void parseSelectedFile(sourceFile,startDate,next);};
  const validateCanonical=async()=>{if(!payload)return;setBusy(true);setError(null);try{setValidation(await validateTaskBulkImport(payload,await hashTaskImportPayload(payload)));}catch(caught){setError(caught instanceof Error?caught.message:"Validation failed");}finally{setBusy(false);}};
  const importCanonical=async()=>{if(!payload||!validation?.valid)return;setBusy(true);setError(null);try{const outcome=await submitTaskBulkImport(payload,validation.canonical_hash,fileLabel||"task-import.xlsx");setResult({tone:"success",text:`${outcome.created_count} tasks imported.`});setPayload(null);setValidation(null);await refreshHistory();}catch(caught){setError(caught instanceof Error?caught.message:"Import failed");}finally{setBusy(false);}};
  const importCurrentSheet=async()=>{if(!readyRows.length)return;setBusy(true);setError(null);setResult(null);try{let reconciled=0;for(const chunk of chunkTaskImportRows(readyRows)){const repaired=await reconcileTaskImportAssignments(chunk);reconciled+=repaired.updated_count;}const started=await beginCurrentSheetTaskImport(await hashRows(readyRows),fileLabel||"task-import.csv",readyRows.length);if(started.replayed&&started.outcome!=="in_progress"&&started.outcome!=="partial"){setResult({tone:"success",text:`This file was already imported. No duplicate tasks were created.${reconciled?` ${reconciled.toLocaleString("en-IN")} existing records were assigned now.`:""}${blockedReminder}`});return;}const outcome=await runTaskImportChunks(started.batch_id,readyRows,(batch,rows)=>commitCurrentSheetTaskImportChunk(batch,rows as typeof readyRows),(done)=>setProgress(done));const message=taskImportOutcomeMessage(outcome);setResult({...message,text:`${message.text}${reconciled?` ${reconciled.toLocaleString("en-IN")} existing records were assigned now.`:""}${blockedReminder}`});await refreshHistory();}catch(caught){setError(caught instanceof Error?caught.message:"Import failed");}finally{setBusy(false);}};
  const confirmIdentity=async(label:string,userProfileId:string)=>{setBusy(true);setError(null);try{await saveTaskImportIdentityAlias(label,userProfileId);setCandidates(await loadTaskImportIdentityCandidates());}catch(caught){setError(caught instanceof Error?caught.message:"Unable to remember this employee name");}finally{setBusy(false);}};
  const correction=()=>downloadBlob(createCorrectionReportCsv(issues),"task-import-corrections.csv","text/csv;charset=utf-8");

  return <section className="text-task-text"><div className="space-y-4">
    {person?<div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 break-words text-sm text-task-text-muted">Every task in the sheet is given to {person.name}.</p><Button disabled={busy} onClick={()=>void download()} variant="secondary"><Download className="size-4"/>Download format</Button></div>:<header className="flex flex-wrap items-start justify-between gap-3"><div><PageTitle>Task Bulk Import</PageTitle></div><div className="flex flex-wrap gap-2"><Button onClick={()=>onBack?.()} variant="secondary">Back to tasks</Button><Button onClick={()=>navigate("/tasks/assigning-left")} variant="secondary">Assigning Left</Button><Button disabled={busy} onClick={()=>void download()}><Download className="size-4"/>Download format</Button></div></header>}
    <details className="ds-card px-4 py-1 text-sm text-task-text-muted sm:px-5"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-bold text-task-text [&::-webkit-details-marker]:hidden">What the sheet needs<ChevronDown aria-hidden className="size-4 text-task-text-muted" /></summary><ul className="list-disc space-y-1.5 pb-4 pl-5"><li>One sheet with 20 columns, the six-column work list, the earlier 18-column CSV or a full workbook: up to 2 MiB and 2,500 records.</li>{person?<li>Name, branch and department can stay empty.</li>:<li>A blank or unclear name stays in Assigning Left.</li>}<li>Every Task needs an uploaded file. Checklists are completed with one tap.</li><li>First Half work is always due at 3:00 PM and Second Half work at 9:00 PM (India time). Write the half in TASK FREQUENCY, for example "Daily - First Half"; it replaces any other due time on the row.</li></ul></details>
    {error?<Notice tone="danger">{error}</Notice>:null}{result?<Notice tone={result.tone}>{result.text}</Notice>:null}
    <div className="ds-card p-4"><div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-end"><label><span className="label">Final task sheet</span><input accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="task-field mt-1" onChange={(event)=>void upload(event.target.files?.[0])} type="file"/></label><label><span className="label">Start schedules from</span><input className="task-field mt-1" max="2100-12-31" min="2020-01-01" onChange={(event)=>void changeStartDate(event.target.value)} type="date" value={startDate}/></label></div></div>
    <TimingPresetFields disabled={busy} onChange={changeTimingPresets} required={requiredTimingPresets} value={timingPresets}/>
    {person&&candidates&&!candidate?<Notice tone="danger">{person.name} cannot be given imported tasks. Check that their account is active.</Notice>:null}
    {draftRows.length&&candidates&&(!person||candidate)?<><div className="ds-card p-4"><ImportReadinessSummary assigned={assigned} assigningLeft={assigningLeft} blocked={eligibility.blockedRows.length} ready={readyRows.length} recurring={recurring} startDate={startDate} total={draftRows.length} unresolvedLabels={mapped.unresolvedAssignees.length} unresolvedNamed={unresolvedNamed}/><div className="mt-4 flex flex-wrap gap-2"><Button disabled={!readyRows.length||busy||eligibility.globalIssues.length>0} onClick={()=>void importCurrentSheet()}><Upload className="size-4"/>{busy?`Importing ${progress}/${readyRows.length}…`:importLabel}</Button>{issues.length?<Button onClick={correction} variant="secondary"><Download className="size-4"/>Download correction report</Button>:null}</div></div><IdentityConfirmationPanel busy={busy} candidates={candidates} onConfirm={(label,userId)=>void confirmIdentity(label,userId)} unresolved={mapped.unresolvedAssignees}/></>:draftRows.length?<Notice tone="task">Matching employee names…</Notice>:null}
    {issueGroups.length?<div className="rounded-xl border border-danger/30 p-4"><h2 className="font-extrabold tracking-[-0.02em]">A few source values still need attention</h2><p className="mt-1 text-sm text-task-text-muted">Grouped below so you are not shown the same message thousands of times.</p><div className="mt-3 space-y-2">{issueGroups.slice(0,20).map((group)=><div className="rounded-lg bg-task-muted p-3 text-sm" key={`${group.field}-${group.reason}`}><p className="font-medium">{group.reason}</p><p className="text-task-text-muted">{group.field} · {group.rows.length} affected row{group.rows.length===1?"":"s"} · {group.guidance}</p></div>)}</div>{issueGroups.length>20?<p className="mt-2 text-sm text-task-text-muted">Download the correction report for the remaining grouped issues.</p>:null}</div>:draftRows.length&&mapped.unresolvedAssignees.length===0?<Notice tone="success">The file is ready. You can import everything now.</Notice>:null}
    {payload?<div className="ds-card p-4"><h2 className="font-extrabold tracking-[-0.02em]">Canonical workbook</h2><div className="mt-3 flex gap-2"><Button disabled={busy} onClick={()=>void validateCanonical()} variant="secondary">Check workbook</Button><Button disabled={!validation?.valid||busy} onClick={()=>void importCanonical()}>Import workbook</Button></div></div>:null}
    {validation?<div className="ds-card p-4"><h2 className="font-extrabold tracking-[-0.02em]">Workbook check</h2><p className="text-sm text-task-text-muted">{validation.summary.requested_count} requested · {validation.summary.error_count} errors</p></div>:null}
    {person?null:<div className="ds-card p-4"><h2 className="font-extrabold tracking-[-0.02em]">Recent imports</h2>{history.length?<div className="mt-3 space-y-2">{history.map((batch)=><div className="rounded-lg bg-task-muted p-3 text-sm" key={batch.id}>{new Date(batch.created_at).toLocaleString("en-IN")} · {batch.safe_file_label??"Import"} · {batch.requested_count} requested / {batch.valid_count} created / {batch.error_count} rejected · {batch.outcome}</div>)}</div>:<p className="mt-2 text-sm text-task-text-muted">No recent imports visible to this account.</p>}</div>}
  </div></section>;
}
