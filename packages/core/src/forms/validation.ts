import { validateFormDefinition } from "./definition.ts";
import { isCompletePhone } from "../phone.ts";
import { normalizeFormAnswer } from "./answers.ts";
import { FORM_OTHER_MAX_LENGTH, formFieldAllowsOther, formOptionValues } from "./options.ts";
import { evaluateFormNavigation } from "./sections.ts";
import type { FormAnswer, FormAnswers, FormFieldDefinition, FormTemplateDefinition, FormValidationIssue, FormValidationResult } from "./types.ts";
import { isEmptyFormValue, isFormFieldVisible } from "./visibility.ts";
import { isFormCrmFilesAnswer, isFormRepeatAnswer } from "./structuredAnswers.ts";

const LAYOUT_TYPES = new Set(["section_header", "divider"]);
const STRING_TYPES = new Set(["text", "textarea", "email", "phone", "date", "datetime", "select", "radio", "user_dropdown", "branch_dropdown", "department_dropdown"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+() .-]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?$/;

function isValidCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return year >= 1 && daysInMonth !== undefined && day >= 1 && day <= daysInMonth;
}

function validateRepeat(field: FormFieldDefinition, value: unknown): FormValidationIssue | undefined {
  const config = field.validation?.repeat;
  if (!isFormRepeatAnswer(value) || !config) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} must list its rows` };
  if (value.count === "NA") return config.allowNa ? undefined : { code: "invalid_shape", fieldKey: field.key, message: `${field.label}: choose how many` };
  const count = Number(value.count);
  if (!Number.isInteger(count) || count < config.min || count > config.max) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label}: choose ${config.min} to ${config.max}` };
  for (let index = 0; index < count; index += 1) {
    const row = value.rows[index] ?? {};
    for (const sub of config.fields) {
      const text = (row[sub.key] ?? "").trim();
      if (!text) { if (sub.required) return { code: "required", fieldKey: field.key, message: `${field.label} ${index + 1}: ${sub.label} is required` }; continue; }
      if (text.length > 500) return { code: "too_long", fieldKey: field.key, message: `${field.label} ${index + 1}: ${sub.label} is too long` };
      const digits = text.replace(/\D/g, "");
      if (sub.type === "phone" && (!PHONE.test(text) || digits.length < 7 || digits.length > 15)) return { code: "invalid_phone", fieldKey: field.key, message: `${field.label} ${index + 1}: ${sub.label} must be a valid phone number` };
      if (sub.type === "select" && sub.options?.length && !formOptionValues(sub.options).includes(text)) return { code: "invalid_option", fieldKey: field.key, message: `${field.label} ${index + 1}: ${sub.label} contains an invalid option` };
    }
  }
  return undefined;
}

export function validateFormField(field: FormFieldDefinition, value: FormAnswer | null | undefined, answers: FormAnswers): FormValidationIssue | undefined {
  if (LAYOUT_TYPES.has(field.type) || !isFormFieldVisible(field, answers)) return undefined;
  if (field.type === "repeat" || field.type === "crm_photo") {
    if (isEmptyFormValue(value)) return field.required ? { code: "required", fieldKey: field.key, message: `${field.label} is required` } : undefined;
    if (field.type === "repeat") return validateRepeat(field, value);
    const max = field.validation?.crm?.maxFiles ?? 1;
    if (!isFormCrmFilesAnswer(value) || value.files.length > max) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label}: add up to ${max} file${max === 1 ? "" : "s"}` };
    return undefined;
  }
  if (isFormRepeatAnswer(value) || isFormCrmFilesAnswer(value)) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} has an answer of the wrong kind` };
  const canonicalValue = STRING_TYPES.has(field.type) && typeof value === "string" ? value.trim() : value;
  const optionBackedCheckbox = field.type === "checkbox" && ((field.options?.length ?? 0) > 0 || field.optionSource !== undefined);
  if (field.required && (isEmptyFormValue(canonicalValue) || (field.type === "checkbox" && !optionBackedCheckbox && canonicalValue !== true))) return { code: "required", fieldKey: field.key, message: `${field.label} is required` };
  if (isEmptyFormValue(canonicalValue)) return undefined;
  const allowsOther = formFieldAllowsOther(field);
  if (STRING_TYPES.has(field.type) && typeof canonicalValue !== "string") return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} must be text` };
  if ((field.type === "number" || field.type === "currency" || field.type === "rating") && (typeof canonicalValue !== "number" || !Number.isFinite(canonicalValue))) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} must be a number` };
  if (field.type === "checkbox" && !optionBackedCheckbox && typeof canonicalValue !== "boolean") return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} must be true or false` };
  if ((field.type === "multiselect" || optionBackedCheckbox) && (!Array.isArray(canonicalValue) || canonicalValue.some((item) => typeof item !== "string") || new Set(canonicalValue).size !== canonicalValue.length)) return { code: "invalid_shape", fieldKey: field.key, message: `${field.label} must be a unique list of options` };
  if (typeof canonicalValue === "string") {
    const location = field.validation?.location;
    if (location?.kind === "india_pin" && !/^[1-9][0-9]{5}$/.test(canonicalValue)) return { code: "invalid_pin", fieldKey: field.key, message: "Enter a six-digit Indian PIN code" };
    if (location?.parentKey && isEmptyFormValue(answers[location.parentKey])) return { code: "missing_location_parent", fieldKey: field.key, message: "Choose the parent location first" };
    if (canonicalValue.length > 5000) return { code: "too_long", fieldKey: field.key, message: `${field.label} is too long` };
    if (field.type === "email" && !EMAIL.test(canonicalValue)) return { code: "invalid_email", fieldKey: field.key, message: `${field.label} must be a valid email` };
    const digits = canonicalValue.replace(/\D/g, "");
    if (field.type === "phone" && (!PHONE.test(canonicalValue) || digits.length < 7 || digits.length > 15)) return { code: "invalid_phone", fieldKey: field.key, message: `${field.label} must be a valid phone number` };
    // A number with its country code ("+..."), as the phone input saves it, must pass that country's rule (10 digits for India).
    if (field.type === "phone" && canonicalValue.trim().startsWith("+") && !isCompletePhone(canonicalValue)) return { code: "invalid_phone", fieldKey: field.key, message: `${field.label} must be a valid phone number for its country` };
    if (field.type === "date" && !isValidCalendarDate(canonicalValue)) return { code: "invalid_date", fieldKey: field.key, message: `${field.label} must be a valid date` };
    if (field.type === "datetime" && (!DATETIME.test(canonicalValue) || !isValidCalendarDate(canonicalValue.slice(0, 10)) || Number.isNaN(Date.parse(canonicalValue)))) return { code: "invalid_datetime", fieldKey: field.key, message: `${field.label} must be a valid datetime` };
    if ((field.type === "select" || field.type === "radio") && !allowsOther && !formOptionValues(field.options).includes(canonicalValue)) return { code: "invalid_option", fieldKey: field.key, message: `${field.label} contains an invalid option` };
    if (field.validation?.minLength !== undefined && canonicalValue.length < field.validation.minLength) return { code: "min_length", fieldKey: field.key, message: `${field.label} is too short` };
    if (field.validation?.maxLength !== undefined && canonicalValue.length > field.validation.maxLength) return { code: "max_length", fieldKey: field.key, message: `${field.label} is too long` };
  }
  if (Array.isArray(canonicalValue) && allowsOther && canonicalValue.some((item) => !formOptionValues(field.options).includes(item) && (!item.trim() || item.length > FORM_OTHER_MAX_LENGTH))) return { code: "invalid_other", fieldKey: field.key, message: `${field.label}: the typed answer must be 1 to ${FORM_OTHER_MAX_LENGTH} characters` };
  if (Array.isArray(canonicalValue) && !allowsOther && canonicalValue.some((item) => !formOptionValues(field.options).includes(item))) return { code: "invalid_option", fieldKey: field.key, message: `${field.label} contains an invalid option` };
  if (typeof canonicalValue === "number") {
    if (field.type === "rating" && (!Number.isInteger(canonicalValue) || canonicalValue < 1 || canonicalValue > 5)) return { code: "invalid_rating", fieldKey: field.key, message: `${field.label} must be an integer from 1 to 5` };
    if (field.validation?.min !== undefined && canonicalValue < field.validation.min) return { code: "minimum", fieldKey: field.key, message: `${field.label} is below the minimum` };
    if (field.validation?.max !== undefined && canonicalValue > field.validation.max) return { code: "maximum", fieldKey: field.key, message: `${field.label} is above the maximum` };
  }
  return undefined;
}

export function validateCompleteForm(template: FormTemplateDefinition, answers: FormAnswers): FormValidationResult {
  const definitionIssues = validateFormDefinition(template);
  const keys = new Set(template.fields.map((field) => field.key));
  const answerIssues: FormValidationIssue[] = Object.keys(answers).filter((key) => !keys.has(key)).map((fieldKey) => ({ code: "unknown_answer", fieldKey, message: `Unknown answer key: ${fieldKey}` }));
  const path = evaluateFormNavigation(template, answers);
  const active = new Set(path.visibleFields.map(f => f.key));
  const normalized: Record<string, FormAnswer> = {};
  for (const field of [...template.fields].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!active.has(field.key)) continue;
    const value = answers[field.key];
    const issue = validateFormField(field, value, normalized);
    if (issue) answerIssues.push(issue);
    if (LAYOUT_TYPES.has(field.type) || !isFormFieldVisible(field, normalized) || isEmptyFormValue(value)) continue;
    const normalizedValue = normalizeFormAnswer(field, value as FormAnswer);
    if (!isEmptyFormValue(normalizedValue)) normalized[field.key] = normalizedValue;
  }
  const issues = [...definitionIssues, ...path.issues, ...answerIssues, ...(!path.submissionAllowed && !path.issues.length ? [{ code: "routing_pending", message: "Answer the routing question before submitting." }] : [])];
  return { valid: issues.length === 0, issues };
}
