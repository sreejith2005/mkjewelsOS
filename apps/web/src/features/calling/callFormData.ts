/**
 * The after-call form, fetched ahead (owner 2026-12-26: the form has to be there the moment a call ends). The linked
 * form's id is remembered on the device, so its questions load while the call is still being saved. Kept in memory
 * for two minutes only, so an edited form is read again.
 */
import type { FormTemplateDefinition } from "@jewelos/core";
import { loadFormDynamicOptions, loadTaskForms } from "@/features/forms/api";

export type CallFormData = Readonly<{ definition: FormTemplateDefinition; options: Awaited<ReturnType<typeof loadFormDynamicOptions>> }>;
const FORM_KEY = "jewelos.calls.form";
const KEEP_MS = 120_000;
const kept = new Map<string, { at: number; data: Promise<CallFormData | null> }>();

/** The form's questions and choices; null when the form is no longer there. */
export function callFormData(templateId: string): Promise<CallFormData | null> {
  const known = kept.get(templateId);
  if (known && Date.now() - known.at < KEEP_MS) return known.data;
  const data = Promise.all([loadTaskForms([templateId], []), loadFormDynamicOptions()]).then(([forms, options]) => {
    const bundle = forms.bundles.find((item) => item.id === templateId);
    return bundle ? { definition: { name: bundle.name, description: bundle.description ?? undefined, sections: bundle.sections, fields: bundle.fields }, options } : null;
  });
  kept.set(templateId, { at: Date.now(), data });
  data.catch(() => { if (kept.get(templateId)?.data === data) kept.delete(templateId); });
  return data;
}

/** Remembers which form opens after a call (its id only). */
export function rememberCallForm(templateId: string) {
  try { window.localStorage.setItem(FORM_KEY, templateId); } catch { /* only a head start */ }
}

/** Fetches the form's code and the last linked form's questions, before they are needed. */
export function warmCallForm() {
  void import("./CallForm").catch(() => undefined);
  try {
    const templateId = window.localStorage.getItem(FORM_KEY);
    if (templateId) void callFormData(templateId).catch(() => undefined);
  } catch { /* only a head start */ }
}

/** For tests. */
export function forgetCallFormsForTests() { kept.clear(); }
