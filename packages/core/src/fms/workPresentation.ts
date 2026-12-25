import { displayFormAnswer } from "../forms/answerDisplay";
import type { FmsWorkState } from "./workContracts";
import type { FormAnswer, FormFieldDefinition } from "../forms/types";
import { normalizeRecordName } from "./recordNaming";

export type FmsReceivedField = Readonly<{ sourceStageKey: string; submissionId: string; formTemplateId: string;
  formName: string; formVersion: number; field: FormFieldDefinition; value: FormAnswer | null; userName?: string | null; valueLabel?: string | null | undefined;
  attachment?: Readonly<{ id: string; name: string; mimeType: string; sizeBytes: number }> | null | undefined }>;
import type { FmsImportedField } from "./dataUpload";

export type FmsWorkContext = Readonly<{
  importedFields?: readonly FmsImportedField[] | undefined;
  recordName?: string | null | undefined;
  workflowName: string; stageName: string; reference: string; referenceKey?: string | null | undefined; instructions: string; expectedResult: string;
  dueAt: string | null; assignedNames: readonly string[]; titleTemplate: string; shortDescription: string; dueLabel: string;
  receivedFields: readonly FmsReceivedField[]; journey: readonly Readonly<{ id: string; stageName: string; status: string;
    employeeName: string | null; visitNumber: number; completedAt: string | null; remark?: string | null | undefined }>[]; nextCursor: string | null;
}>;
export type FmsPreviousForm = Readonly<{ id: string; stageName: string; visitNumber: number; isInitial: boolean;
  submittedAt: string | null; submittedBy: string | null; fields: readonly FmsReceivedField[] }>;
export type FmsPreviousFormsPage = Readonly<{ forms: readonly FmsPreviousForm[]; nextCursor: string | null }>;

/** Format only the server's authorized field projection, using its historical labels. */
export function presentFmsWorkContext(context: FmsWorkContext) {
  const substitutions = new Map<string, string>([["stage", context.stageName], ["workflow", context.workflowName], ["reference", context.reference]]);
  const answers = context.receivedFields.map(received => {
    const value = received.field.type === "file" && received.value !== null ? "Attachment provided" : received.value;
    const field = received.field.type === "file" ? { ...received.field, type: "text" as const } : received.field;
    const lookups = received.field.type === "user_dropdown" && typeof received.value === "string"
      ? { users: new Map([[received.value, received.userName || "Historical employee"]]) } : {};
    const shown = received.valueLabel || displayFormAnswer(field, value, lookups);
    const display = shown || "Not provided";
    substitutions.set(`${received.sourceStageKey}.${received.field.key}`, display);
    return { label: received.field.label, display, answered: !!shown, source: `${received.formName} · v${received.formVersion}` };
  });
  const reference = context.referenceKey ? substitutions.get(context.referenceKey) || context.reference : context.reference;
  substitutions.set("reference", reference);
  let unresolved = false;
  const substituted = context.titleTemplate.slice(0, 500).replace(/\{([^{}]+)\}/g, (_match: string, key: string) => {
    const value = substitutions.get(key);
    if (value === undefined) { unresolved = true; return ""; }
    return value;
  }).trim();
  const title = normalizeRecordName(context.recordName) ?? (!unresolved && substituted ? substituted.slice(0, 250) : fmsGenericWorkTitle(context.workflowName, context.stageName));
  return { title, generic: title === fmsGenericWorkTitle(context.workflowName, context.stageName),
    reference, answers, instructions: context.instructions, expectedResult: context.expectedResult, shortDescription: context.shortDescription,
    dueAt: context.dueAt, dueLabel: context.dueLabel || "Due", assignedNames: context.assignedNames,
    journey: context.journey, nextCursor: context.nextCursor };
}

/** "Workflow — Step": the name used when nothing names the work (the database's fms_run_display_name matches it). */
export function fmsGenericWorkTitle(workflowName: string, stageName: string): string {
  return `${workflowName} — ${stageName}`;
}

/** "FMS-20261109-00001234" -> "#1234": short enough to read out to a colleague. */
export function fmsShortReference(reference: string): string {
  const identifier = reference.trim();
  const digits = /(\d+)\D*$/.exec(identifier)?.[1];
  return digits ? `#${digits.replace(/^0+(?=\d)/, "")}` : identifier;
}

/**
 * The title people read. The long run reference never shows; it becomes a short number. A named
 * title (a customer, an order) is shown as is. A generic "Workflow — Step" title gets the short
 * number so two otherwise identical tasks can still be told apart.
 */
export function fmsWorkTitle(title: string, reference: string, generic = true): string {
  const identifier = reference.trim();
  if (!identifier) return title;
  const short = fmsShortReference(identifier);
  const shown = title.split(identifier).join(short).trim();
  return !generic || shown.includes(short) ? shown || short : `${shown} · ${short}`;
}

/** Approval and deferred forms still need their server-authorized stage controls. */
export function fmsOutcomeReplacesStage(state: FmsWorkState): boolean {
  return state !== "form_saved_pending_completion" && state !== "awaiting_approval" && state !== "awaiting_other_doers";
}
