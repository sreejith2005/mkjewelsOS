export const FMS_UPLOAD_FIELD_TYPES = ["text", "identifier", "number", "decimal", "phone", "date", "datetime", "boolean"] as const;
export type FmsUploadFieldType = typeof FMS_UPLOAD_FIELD_TYPES[number];
export type FmsImportedField = Readonly<{ id: string; label: string; value: string | number | boolean; prefillKey?: string | undefined; type?: FmsUploadFieldType | undefined }>;
export type FmsUploadField = Readonly<{
  id: string;
  label: string;
  aliases: readonly string[];
  type: FmsUploadFieldType;
  required: boolean;
  unique: boolean;
  visible: boolean;
  condition?: boolean | undefined;
  prefillKey?: string | undefined;
}>;
export const FMS_UPLOAD_MAPPINGS = ["titleField", "branchField", "departmentField", "assigneeField", "dueField"] as const;
/**
 * What an uploaded status does to a running workflow (0632): while one of the `from` steps is open, a record
 * with one of `values` moves to `to`. Without `to` the status simply belongs to those steps. A status that
 * fits neither is listed for a person to check, and nothing ever moves back.
 */
export type FmsStatusMove = Readonly<{ id: string; values: readonly string[]; from: readonly string[]; to?: string | undefined }>;
export type FmsUploadSchema = Readonly<{
  fields: readonly FmsUploadField[];
  statusField?: string | undefined;
  statusMoves?: readonly FmsStatusMove[] | undefined;
  titleField?: string | undefined;
  branchField?: string | undefined;
  departmentField?: string | undefined;
  assigneeField?: string | undefined;
  dueField?: string | undefined;
}>;

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export const normalizeFmsUploadHeader = (header: string) => header.replace(/^\uFEFF/, "").trim().toLowerCase();

export function parseFmsUploadSchema(raw: unknown): FmsUploadSchema | undefined {
  if (!object(raw) || !Array.isArray(raw.fields) || raw.fields.length > 100) return;
  const fields: FmsUploadField[] = [];
  for (const field of raw.fields) {
    if (!object(field) || typeof field.id !== "string" || typeof field.label !== "string" ||
      !Array.isArray(field.aliases) || !field.aliases.every((alias): alias is string => typeof alias === "string") ||
      typeof field.required !== "boolean" || typeof field.unique !== "boolean" || typeof field.visible !== "boolean" ||
      (field.condition !== undefined && typeof field.condition !== "boolean") ||
      (field.prefillKey !== undefined && typeof field.prefillKey !== "string")) return;
    const type = FMS_UPLOAD_FIELD_TYPES.find(type => type === field.type);
    if (!type) return;
    fields.push({ id: field.id, label: field.label, aliases: field.aliases, type, required: field.required, unique: field.unique, visible: field.visible, condition: field.condition, prefillKey: field.prefillKey });
  }
  const mappings: Partial<Record<typeof FMS_UPLOAD_MAPPINGS[number], string>> = {};
  for (const key of FMS_UPLOAD_MAPPINGS) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return;
    mappings[key] = value;
  }
  if (raw.statusField === undefined && raw.statusMoves === undefined) return { fields, ...mappings };
  if (typeof raw.statusField !== "string" || !Array.isArray(raw.statusMoves) || raw.statusMoves.length > 30) return;
  const statusMoves: FmsStatusMove[] = [];
  const texts = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 50 && value.every((item) => typeof item === "string");
  for (const move of raw.statusMoves) {
    if (!object(move) || !texts(move.values) || !texts(move.from) || (move.to !== undefined && typeof move.to !== "string")) return;
    statusMoves.push({ id: typeof move.id === "string" ? move.id : `move_${statusMoves.length + 1}`, values: move.values, from: move.from, ...(move.to ? { to: move.to } : {}) });
  }
  return { fields, ...mappings, statusField: raw.statusField, statusMoves };
}

/** The same rules for steps that were given new keys, as when a whole workflow is imported. */
export function remapFmsStatusMoves(schema: FmsUploadSchema | undefined, keys: ReadonlyMap<string, string>): FmsUploadSchema | undefined {
  return !schema?.statusMoves ? schema : { ...schema, statusMoves: schema.statusMoves.map((move) => ({ ...move, from: move.from.map((key) => keys.get(key) ?? key), ...(move.to ? { to: keys.get(move.to) ?? move.to } : {}) })) };
}

export const normalizeFmsStatus = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/** The server repeats these checks (0632). `stages` lets the builder name a step that is gone. */
export function validateFmsStatusMoves(schema: FmsUploadSchema, stages?: readonly Readonly<{ key: string; type: string }>[]): string[] {
  if (!schema.statusField && !schema.statusMoves?.length) return [];
  const errors = new Set<string>();
  const field = schema.fields.find((item) => item.id === schema.statusField);
  if (!field?.visible || !["text", "identifier"].includes(field.type)) errors.add("Choose a visible text column as the status.");
  if (!schema.statusMoves?.length) errors.add("Add at least one status rule.");
  const seen = new Set<string>();
  for (const move of schema.statusMoves ?? []) {
    if (!move.values.length || move.values.some((value) => !value.trim() || value.length > 120) || move.values.length > 20) errors.add("Each status rule needs a status.");
    if (!move.from.length) errors.add("Each status rule needs the steps it applies to.");
    if (move.to && move.from.includes(move.to)) errors.add("A status rule cannot move a step to itself.");
    for (const value of move.values) for (const from of move.from) {
      const pair = `${normalizeFmsStatus(value)}\n${from}`;
      if (seen.has(pair)) errors.add("Two status rules cover the same status and step.");
      seen.add(pair);
    }
    if (stages && (move.from.some((key) => !stages.some((stage) => stage.key === key && ["task", "form", "approval"].includes(stage.type))) || (move.to && !stages.some((stage) => stage.key === move.to)))) {
      errors.add("A status rule names a step that is no longer in this workflow.");
    }
  }
  return [...errors];
}

export function validateFmsUploadSchema(schema: FmsUploadSchema | undefined): string[] {
  if (!schema?.fields.length) return ["Configure at least one upload header."];
  const errors = new Set<string>();
  const names = new Set<string>();
  const ids = new Set<string>();
  const prefillKeys = new Set<string>();
  for (const field of schema.fields) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(field.id) || ids.has(field.id)) errors.add("Each field must have a distinct internal ID.");
    ids.add(field.id);
    if (field.aliases.length > 10) errors.add("Each header supports up to 10 aliases.");
    for (const text of [field.label, ...field.aliases]) {
      const name = normalizeFmsUploadHeader(text);
      if (!name || text.length > 120 || names.has(name) || /^[=+\-@]|[\t\r\n]/.test(text.trim())) errors.add("Use distinct, nonempty headers and aliases of up to 120 characters.");
      names.add(name);
    }
    if (field.prefillKey) {
      if (!field.visible || field.type === "phone" || !/^[a-z][a-z0-9_]{0,63}$/.test(field.prefillKey) || prefillKeys.has(field.prefillKey)) {
        errors.add("Use a different valid form question key for each visible prefill field.");
      }
      prefillKeys.add(field.prefillKey);
    }
    if (field.condition && (!field.visible || field.type === "phone")) errors.add("Condition fields must be visible and cannot be phone fields.");
  }
  const keys = schema.fields.filter(field => field.unique).length;
  if (keys < 1 || keys > 8) errors.add("Select one to eight fields to identify each record.");
  for (const mapping of FMS_UPLOAD_MAPPINGS) {
    const target = schema[mapping];
    if (!target) continue;
    const field = schema.fields.find(item => item.id === target);
    if (!field || (mapping === "titleField" && (!field.visible || field.type === "phone")) ||
      (mapping === "dueField" && field.type !== "date" && field.type !== "datetime") ||
      (["branchField", "departmentField", "assigneeField"].includes(mapping) && !["text", "identifier"].includes(field.type))) {
      errors.add("Choose compatible fields for record mappings.");
    }
  }
  return [...errors, ...validateFmsStatusMoves(schema)];
}

export function matchFmsUploadHeaders(schema: FmsUploadSchema, headers: readonly string[], overrides: Readonly<Record<string, number>> = {}) {
  const normalized = headers.map(normalizeFmsUploadHeader);
  const columns: Record<string, number> = Object.create(null);
  const errors: string[] = [];
  const used = new Set<number>();
  for (const field of schema.fields) {
    const aliases = [field.label, ...field.aliases].map(normalizeFmsUploadHeader);
    const selected = overrides[field.id];
    const candidates = selected === undefined ? normalized.flatMap((name, index) => name && aliases.includes(name) ? [index] : []) :
      Number.isInteger(selected) && selected >= 0 && selected < headers.length ? [selected] : [];
    if (candidates.length > 1 || (candidates[0] !== undefined && used.has(candidates[0]))) errors.push("Choose one distinct column for " + field.label + ".");
    else if (candidates[0] !== undefined) {
      columns[field.id] = candidates[0];
      used.add(candidates[0]);
    } else if (field.required || field.unique) errors.push("Required header is missing: " + field.label + ".");
  }
  const extras = headers.flatMap((header, index) => used.has(index) ? [] : [header.trim() || "Blank column " + (index + 1)]);
  return { columns, extras, errors };
}
