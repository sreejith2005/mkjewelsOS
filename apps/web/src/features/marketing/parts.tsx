import { useRef, useState } from "react";
import { toast } from "sonner";
import { label } from "@jewelos/core/marketing";
import { addMarketingFile, listMarketing, marketingFileUrl, marketingRead, marketingWrite, type EvidenceTarget } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { Panel } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { Ask, Loaded, Mini, RecordForm, Table, day, instant, useLoad, useMarket, useRun, type Any, type Question } from "./kit";

/** KPI targets of a campaign or an activity. An approved target changes only with a reason, and keeps the first value. */
export function Targets({ campaignId, activityId, targets, kpis, editable }: { campaignId: string; activityId?: string; targets: readonly Any[]; kpis: readonly Any[]; editable: boolean }) {
  const { boot } = useMarket();
  const [form, setForm] = useState<Any | "new" | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  return (
    <Panel action={editable ? <Mini onClick={() => setForm("new")}>Add target</Mini> : null} title="KPI targets">
      <Table actions={editable ? (row) => <><Mini onClick={() => setForm(row)}>Change</Mini><Mini danger onClick={() => setAsk({ title: "Remove target", label: "Reason", required: true, danger: true, confirm: "Remove", run: (note) => marketingWrite("marketing_archive", { p_entity: "kpi_target", p_id: row.id, p_version: row.version, p_reason: note }) })}>Remove</Mini></> : undefined}
        columns={[["kpi_id", "KPI", "name"], ["target", "Target", "unit"], ["original_target", "First target", "unit"], ["actual", "Actual", "unit"], ["change_reason", "Reason for the change"]]} empty="No targets yet" rows={targets.map((row) => ({ ...row, unit: boot.kpis.find((kpi: Any) => kpi.id === row.kpi_id)?.unit, actual: kpis?.find((kpi) => kpi.kpi_id === row.kpi_id)?.actual }))} />
      {form ? <RecordForm entity="kpi_target" onClose={() => setForm(null)} preset={{ campaign_id: campaignId, ...(activityId ? { activity_id: activityId } : {}) }} row={form === "new" ? undefined : form} title={form === "new" ? "New KPI target" : "Change target"} {...(form === "new" ? { only: ["kpi_id", "target"] } : { only: ["target", "change_reason"] })} /> : null}
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Panel>
  );
}

const ACCEPT = ".jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.webm,.csv,.xlsx,.docx,.pptx";
/** Evidence and documents of one record: upload, preview, review. Photos load only when asked for. */
export function Files({ target, targetId, editable, rows, category, reportId, title = "Documents" }: { target: EvidenceTarget; targetId: string; editable: boolean; rows?: readonly Any[]; category?: string; reportId?: string; title?: string }) {
  const { boot, tenantId, refresh } = useMarket();
  const { busy, run } = useRun();
  const input = useRef<HTMLInputElement>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const [photos, setPhotos] = useState<Readonly<Record<string, string>>>({});
  const [progress, setProgress] = useState("");
  const loaded = useLoad(() => rows ? Promise.resolve({ rows, total: rows.length }) : listMarketing<Any>("evidence", { [`${target}_id`]: targetId, ...(target === "campaign" ? { activity_id: null as unknown as string } : {}) }, 200), [target, targetId, rows]);
  const upload = async (files: readonly File[]) => {
    let failed = 0;
    for (const [index, file] of files.entries()) {
      setProgress(`Uploading ${index + 1} of ${files.length}`);
      try { await addMarketingFile(tenantId, target, targetId, file, { category: category ?? "other", ...(reportId ? { report_id: reportId } : {}) }); } catch (cause) { failed += 1; toast.error(`${file.name}: ${errorMessage(cause)}`); }
    }
    setProgress("");
    if (failed < files.length) toast.success(`${files.length - failed} added`);
    refresh();
  };
  const open = async (row: Any) => { if (row.url) { window.open(row.url, "_blank", "noopener,noreferrer"); return; } const tab = window.open("", "_blank"); try { const url = await marketingFileUrl(row.id); if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url; } catch (cause) { tab?.close(); toast.error(errorMessage(cause)); } };
  const review = (row: Any, decision: string) => decision === "rejected" ? setAsk({ title: "Reject this evidence", label: "Reason", required: true, danger: true, confirm: "Reject", run: (note) => marketingWrite("marketing_evidence_review", { p_ids: [row.id], p_decision: "rejected", p_reason: note }) }) : void run(() => marketingWrite("marketing_evidence_review", { p_ids: [row.id], p_decision: decision }), "Accepted");
  return (
    <Panel action={editable ? <span className="flex flex-wrap items-center"><Mini disabled={!!progress} onClick={() => input.current?.click()}>{progress || "Add files"}</Mini><Mini onClick={() => setAsk({ title: "Add a link", fields: [["url", "Link", "text", "r"], ["title", "Title", "text"]], confirm: "Add", done: "Added", run: (_, values) => marketingWrite("marketing_evidence_add", { p_data: { ...values, target, target_id: targetId, category: category ?? "other", ...(reportId ? { report_id: reportId } : {}) } }) })}>Add link</Mini></span> : null} title={title}>
      <input accept={ACCEPT} aria-label="Choose files" className="hidden" multiple onChange={(event) => { const files = [...event.target.files ?? []]; event.target.value = ""; if (files.length) void upload(files); }} ref={input} type="file" />
      <Loaded state={loaded}>{(page) => {
        const images = page.rows.filter((row) => row.mime_type?.startsWith("image/"));
        const missing = images.filter((row) => !photos[row.id]);
        return <>
          {images.length ? <div className="mb-3">{missing.length ? <Button data-screen disabled={busy} onClick={() => void run(async () => { const urls = await Promise.all(missing.slice(0, 24).map(async (row) => [row.id, await marketingFileUrl(row.id)] as const)); setPhotos((old) => ({ ...old, ...Object.fromEntries(urls) })); })} variant="secondary">Show {Math.min(24, missing.length)} {missing.length === 1 ? "photo" : "photos"}</Button> : null}
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{images.filter((row) => photos[row.id]).map((row) => <figure key={row.id}><img alt={row.title ?? row.file_name} className="aspect-square w-full rounded-lg border border-task-border object-cover" loading="lazy" src={photos[row.id]} /><figcaption className="truncate text-xs text-task-text-muted">{row.title ?? row.file_name}</figcaption></figure>)}</div></div> : null}
          <Table actions={(row) => <span data-screen>{target === "activity" && boot.can.verify && row.status !== "accepted" ? <><Mini onClick={() => review(row, "accepted")}>Accept</Mini>{row.status !== "rejected" ? <Mini danger onClick={() => review(row, "rejected")}>Reject</Mini> : null}</> : null}{editable && row.status !== "accepted" && (row.created_by === boot.me || boot.can.manage) ? <Mini danger onClick={() => void run(() => marketingWrite("marketing_evidence_remove", { p_id: row.id }), "Removed")}>Remove</Mini> : null}</span>}
            columns={[["shown", "File or link"], ["kindOf", "For"], ["status", "Status", "status"], ["created_by", "Added by", "name"], ["created_at", "Added", "instant"], ["rejection_reason", "Reason"]]} empty="Nothing added yet" onOpen={(row) => void open(row)} rows={page.rows.map((row) => ({ ...row, shown: row.title ?? row.file_name ?? row.url, kindOf: label(row.category) }))} />
        </>;
      }}</Loaded>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Panel>
  );
}

const ignore = new Set(["tenant_id", "parent_id", "path", "sort_order", "ref"]);
/** What was recorded, in words: names for people and records, dates as dates, codes as labels. */
const short = (value: unknown, name: (id: unknown) => string): string => {
  if (value === null || value === undefined || value === "") return "empty";
  if (Array.isArray(value)) return value.length ? value.map((item) => short(item, name)).join(", ").slice(0, 200) : "none";
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${label(key.replace(/_id$/, ""))} ${short(item, name)}`).join(", ").slice(0, 200);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const text = String(value);
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(text)) return name(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return instant(text);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return day(text);
  return /^[a-z]+(_[a-z]+)*$/.test(text) ? label(text) : text.slice(0, 160);
};
const DONE: Readonly<Record<string, string>> = { start: "started", progress: "progress updated", block: "blocked", unblock: "unblocked", cancel: "cancelled", submit: "sent for verification", owner_verify: "checked by the owner", mis_verify: "checked by MIS", request_corrections: "sent back for corrections", reopen: "reopened", go_live: "went live", complete_execution: "execution completed", hold: "put on hold", resume: "resumed", close: "closed", archive: "archived", restore: "restored", wait_agency: "waiting for the agency", wait_approval: "waiting for approval" };
const happened = (action: string): string => { const text = action.replace("marketing_", ""); const end = Object.keys(DONE).find((key) => text.endsWith(`_${key}`)); return label(end ? `${text.slice(0, -end.length - 1)} ${DONE[end]}` : text); };
/** Who changed what, when and why, from the audit log. */
export function History({ id }: { id: string }) {
  const { name } = useMarket();
  const state = useLoad(() => marketingRead<readonly Any[]>("marketing_history", { p_id: id }), [id]);
  return <Panel title="History"><Loaded state={state}>{(rows) => <ol className="space-y-3 text-sm">{rows.map((row, index) => <li className="border-l-2 border-gold/40 pl-3" key={index}><p className="font-medium">{happened(row.action)}</p><p className="text-xs text-task-text-muted">{name(row.by)} · {instant(row.at)}</p>{row.new && typeof row.new === "object" ? <ul className="mt-1 text-xs">{Object.entries(row.new as Any).filter(([key, value]) => !ignore.has(key) && value !== null).slice(0, 12).map(([key, value]) => <li className="break-words" key={key}><span className="text-task-text-muted">{label(key.replace(/_id$/, ""))}: </span>{row.old?.[key] !== undefined ? <><s className="text-task-text-muted">{short(row.old[key], name)}</s> </> : null}{short(value, name)}</li>)}</ul> : null}</li>)}</ol>}</Loaded></Panel>;
}
