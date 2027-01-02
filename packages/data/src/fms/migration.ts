import { getSupabase } from "@jewelos/api-client/client";
import type { Json, MigrationMapping, MigrationRecord, MigrationSourceRow, MigrationStep, MigrationTarget } from "@jewelos/core";
import { migrationChunks } from "@jewelos/core";

type Rpc = PromiseLike<{ data: unknown; error: { message: string } | null }>;
async function result(request: Rpc) {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === "string" ? value : "";
const count = (value: unknown) => typeof value === "number" ? value : 0;

export type FmsMigrationBatch = Readonly<{ id: string; status: string; fileName: string; records: number; rows: number; createdAt: string; uploader: string; version: number; counts: Readonly<Record<string, number>>; leftovers: number; keptRows: number }>;
const batch = (raw: unknown): FmsMigrationBatch => {
  const v = record(raw);
  return { id: text(v.id), status: text(v.status), fileName: text(v.fileName), records: count(v.records), rows: count(v.rows), createdAt: text(v.createdAt), uploader: text(v.uploader), version: count(v.version),
    counts: Object.fromEntries(Object.entries(record(v.counts)).map(([key, value]) => [key, count(value)])), leftovers: count(v.leftovers), keptRows: count(v.keptRows) };
};
const sourceRow = (raw: unknown): MigrationSourceRow => {
  const v = record(raw);
  return { sheet: text(v.sheet), row: count(v.row), cells: items(v.cells).map((cell) => { const c = record(cell); return { label: text(c.label), value: text(c.value) }; }) };
};

/** The published version's steps, questions and people, as the file reader needs them. */
export async function loadMigrationTarget(flowId: string, startMode: string): Promise<MigrationTarget> {
  const db = getSupabase();
  const [stages, people] = await Promise.all([
    db.from("fms_stages").select("id,stage_key,name,step_type,sort_order,form_template_id,default_next_stage_id,planned_time_rule").eq("fms_flow_id", flowId).order("sort_order"),
    db.from("user_profiles").select("id,employee_name,account_status,working_status,is_login_enabled").is("removed_at", null).order("employee_name").limit(1000),
  ]);
  if (stages.error) throw new Error(stages.error.message);
  if (people.error) throw new Error(people.error.message);
  const forms = [...new Set(stages.data.flatMap((stage) => stage.form_template_id ? [stage.form_template_id] : []))];
  const [rules, fields] = await Promise.all([
    db.from("fms_branch_rules").select("fms_stage_id,source_type,source_key,condition_value,next_stage_id,sort_order").in("fms_stage_id", stages.data.map((stage) => stage.id)).order("sort_order"),
    forms.length ? db.from("form_fields").select("form_template_id,field_key,field_name,field_type,options,dropdown_option_snapshot,sort_order").in("form_template_id", forms).order("sort_order") : Promise.resolve({ data: [], error: null }),
  ]);
  if (rules.error) throw new Error(rules.error.message);
  if (fields.error) throw new Error(fields.error.message);
  const keyOf = new Map(stages.data.map((stage) => [stage.id, stage.stage_key]));
  const options = (raw: unknown) => items(raw).flatMap((option) => { const o = record(option); const value = text(o.value) || (typeof option === "string" ? option : ""); return value ? [{ value, label: text(o.label) || value }] : []; });
  const steps = stages.data.map((stage): MigrationStep => {
    const outcome = text(record(record(stage.planned_time_rule).terminal).outcome);
    return {
      key: stage.stage_key, name: stage.name, type: stage.step_type, order: stage.sort_order, formTemplateId: stage.form_template_id, next: stage.default_next_stage_id ? keyOf.get(stage.default_next_stage_id) ?? null : null,
      outcome: outcome === "won" || outcome === "lost" || outcome === "do_not_contact" || outcome === "other" ? outcome : null,
      routes: (rules.data ?? []).filter((rule) => rule.fms_stage_id === stage.id).map((rule) => ({ field: rule.source_type === "form_answer" ? rule.source_key : null, values: routeValues(rule.condition_value), to: rule.next_stage_id ? keyOf.get(rule.next_stage_id) ?? null : null })),
      fields: (fields.data ?? []).filter((field) => field.form_template_id === stage.form_template_id).map((field) => { const snapshot = options(field.dropdown_option_snapshot); return { key: field.field_key, label: field.field_name, type: field.field_type, options: snapshot.length ? snapshot : options(field.options) }; }),
    };
  });
  return { startMode, steps, people: people.data.map((person) => ({ id: person.id, name: person.employee_name, active: person.account_status === "active" && person.is_login_enabled === true && !["inactive", "resigned"].includes(person.working_status ?? "") })) };
}
function routeValues(value: string | null): string[] {
  if (!value) return [];
  if (value.startsWith("[")) { try { return items(JSON.parse(value)).filter((item): item is string => typeof item === "string"); } catch { return [value]; } }
  return [value];
}

export async function listFmsMigrations(flowId: string): Promise<{ batches: FmsMigrationBatch[]; mapping: Partial<MigrationMapping> | null }> {
  const v = record(await result(getSupabase().rpc("list_fms_migrations", { p_flow_id: flowId })));
  const mapping = record(v.mapping);
  return { batches: items(v.batches).map(batch), mapping: mapping.leads && mapping.history ? mapping as Partial<MigrationMapping> : null };
}

/** Sends the whole file and lets the server compare it with what is already in JewelOS. Nothing is imported yet. */
export async function checkFmsMigration(input: Readonly<{ flowId: string; fileName: string; mapping: MigrationMapping; records: readonly MigrationRecord[]; leftovers: readonly Readonly<{ reason: string; row: MigrationSourceRow }>[]; rowCount: number }>, progress: (sent: number) => void): Promise<FmsMigrationBatch> {
  const db = getSupabase(); const id = crypto.randomUUID();
  await result(db.rpc("begin_fms_migration", { p_flow_id: input.flowId, p_batch_id: id, p_file_name: input.fileName, p_total_records: input.records.length, p_total_rows: input.rowCount, p_mapping: input.mapping as unknown as Json }));
  for (const chunk of migrationChunks(input.records)) {
    await result(db.rpc("append_fms_migration_records", { p_batch_id: id, p_first: chunk.first, p_records: chunk.items as unknown as Json }));
    progress(chunk.first + chunk.items.length - 1);
  }
  for (const chunk of migrationChunks(input.leftovers)) await result(db.rpc("append_fms_migration_leftovers", { p_batch_id: id, p_first: chunk.first, p_rows: chunk.items as unknown as Json }));
  return batch(await result(db.rpc("prepare_fms_migration", { p_batch_id: id })));
}
export const runFmsMigration = async (id: string) => batch(await result(getSupabase().rpc("run_fms_migration", { p_batch_id: id, p_limit: 50 })));
export const retryFmsMigration = async (id: string) => batch(await result(getSupabase().rpc("retry_fms_migration", { p_batch_id: id })));
export async function undoFmsMigration(id: string, confirmation: string) {
  const v = record(await result(getSupabase().rpc("undo_fms_migration", { p_batch_id: id, p_confirmation: confirmation })));
  return { removed: count(v.removed), remaining: count(v.remaining), kept: count(v.kept) };
}
export type FmsMigrationItem = Readonly<{ key: string; status: string; detail: string; instanceId: string; row: MigrationSourceRow | null }>;
export async function getFmsMigration(id: string, status: string, offset: number): Promise<{ batch: FmsMigrationBatch; items: FmsMigrationItem[] }> {
  const v = record(await result(getSupabase().rpc("get_fms_migration", { p_batch_id: id, ...(status ? { p_status: status } : {}), p_offset: offset })));
  return { batch: batch(v), items: items(v.items).map((raw) => { const item = record(raw); return { key: text(item.key), status: text(item.status), detail: text(item.detail), instanceId: text(item.instanceId), row: item.row ? sourceRow(item.row) : null }; }) };
}
/** The old sheet's rows behind one run, or null when it did not come from a migration. */
export async function getFmsMigrationSource(instanceId: string): Promise<{ fileName: string; importedAt: string; rows: MigrationSourceRow[] } | null> {
  const value = await result(getSupabase().rpc("get_fms_migration_source", { p_instance_id: instanceId }));
  if (!value) return null;
  const v = record(value);
  return { fileName: text(v.fileName), importedAt: text(v.importedAt), rows: items(v.rows).map(sourceRow) };
}
