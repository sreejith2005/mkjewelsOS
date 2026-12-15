import { displayFormAnswer } from "../forms/answerDisplay";
import { parseFormOptions } from "../forms/options";
import { FORM_DRAFT_FIELD_TYPES, type FormFieldDefinition, type FormFieldType, type FormValidation } from "../forms/types";

/**
 * A CRM V2 timeline entry's captured form (migration 0561): the server sends every question of the
 * submission as it was when sent, with the stored answer and the names of the people, stores and
 * departments it points to; this turns them into readable rows, grouped by the form's sections.
 */
export type ActivityAnswerInput = Readonly<{
  key: string; label: string | null; type: string | null; section: string | null;
  value: unknown; options: unknown; validation: unknown; names: Readonly<Record<string, string>>;
}>;
export type ActivityAnswerRow = Readonly<{ key: string; label: string; display: string; answered: boolean }>;
export type ActivityAnswerGroup = Readonly<{ key: string; title: string | null; rows: readonly ActivityAnswerRow[] }>;

const TYPES: ReadonlySet<string> = new Set(FORM_DRAFT_FIELD_TYPES);

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

function sectionTitles(sections: unknown): Map<string, string> {
  const titles = new Map<string, string>();
  if (!Array.isArray(sections)) return titles;
  for (const entry of sections) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.key === "string" && record.key) titles.set(record.key, typeof record.title === "string" && record.title ? record.title : record.key);
  }
  return titles;
}

export function activityAnswerRow(answer: ActivityAnswerInput, index: number): ActivityAnswerRow {
  const type = (answer.type && TYPES.has(answer.type) ? answer.type : "text") as FormFieldType;
  const validation = answer.validation && typeof answer.validation === "object" && !Array.isArray(answer.validation)
    // The form's own saved validation object (repeat sub-questions, limits); only read for display.
    ? answer.validation as FormValidation : undefined;
  const field: FormFieldDefinition = {
    key: answer.key, label: answer.label ?? answer.key, type, sortOrder: index,
    ...(parseFormOptions(answer.options) ? { options: parseFormOptions(answer.options) } : {}),
    ...(validation ? { validation } : {}),
  };
  const names = new Map(Object.entries(answer.names ?? {}));
  const display = isEmpty(answer.value) ? "" : displayFormAnswer(field, answer.value, { users: names, branches: names, departments: names });
  return { key: answer.key, label: field.label, display, answered: display.trim() !== "" };
}

/** Rows in the form's order, one group per section (questions outside a section first). */
export function activityAnswerGroups(answers: readonly ActivityAnswerInput[], sections: unknown): readonly ActivityAnswerGroup[] {
  const titles = sectionTitles(sections);
  const groups: { key: string; title: string | null; rows: ActivityAnswerRow[] }[] = [];
  answers.forEach((answer, index) => {
    const key = answer.section ?? "";
    let group = groups.find((item) => item.key === key);
    if (!group) {
      group = { key, title: key ? titles.get(key) ?? null : null, rows: [] };
      groups.push(group);
    }
    group.rows.push(activityAnswerRow(answer, index));
  });
  return groups;
}
