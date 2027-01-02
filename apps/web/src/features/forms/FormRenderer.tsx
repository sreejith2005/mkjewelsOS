import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Paperclip } from "@/components/icons";
import { describeFormRule, isCompletePhone, evaluateFormNavigation, displayFormAnswer, FORM_OTHER_MAX_LENGTH, formFieldAllowsOther, formLocationScope, formOptionValues, reconcileFormPreviewAnswers, formCompletionProgress, formUsesSteps, isFinalFormStep, nextFormStepKey, normalizeFormAnswers, openingFormAnswers, previousFormStepKey, resolveFormOptions, updateVisibleFormAnswers, validateCompleteForm, validateFormStep, visibleFormSections, type FormAnswer, type FormAnswers, type FormFieldDefinition, type FormMasterOption, type FormTemplateDefinition, type FormValidationIssue, type FormCrmServices, type CustomerFormCheck, uniqueFormChecks, type FormPrefill, type CrmStore, type FormOpeningContext, formOpeningSource, hasPermission, clientDetailsForForm, formChoiceValueFromText, isClientPhoneQuestion, isPincodeQuestion, crmCustomerPath } from "@jewelos/core";
import { toast } from "sonner";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { signedFormFileUrl, uploadFormFile } from "./api";
import { RatingField } from "./RatingField";
import { CrmChoiceField, CrmPhotoField, RepeatField } from "./CrmQuestions";
import { useFormCrmServices } from "./crmServicesContext";
import { FormUserField } from "./FormUserField";
import { FormLocationField } from "./FormLocationField";
import { FormPhoneInput } from "./FormPhoneInput";
import { CustomerVerifyInForm } from "./CustomerVerifyInForm";
import { useOptionalAuth } from "@/auth/AuthContext";
import { verifyCustomerInForm } from "@jewelos/data/customers/api";

/**
 * Choices for Users, branch and department questions. A person carries what a Users question's
 * filter reads (migration 0391); older cached copies without those details simply match no
 * attribute rule. `designations` and `franchises` are only needed by the form builder.
 */
export type DynamicOptions = {
  users: Array<{ id: string; label: string; branchId?: string | null; departmentId?: string | null; designationId?: string | null; franchiseId?: string | null; role?: string | null }>;
  branches: Array<{ id: string; label: string; franchiseId?: string | null }>;
  departments: Array<{ id: string; branchId: string | null; label: string }>;
  masters: FormMasterOption[];
  designations?: Array<{ id: string; label: string }>;
  franchises?: Array<{ id: string; label: string }>;
};
const EMPTY_OPTIONS: DynamicOptions = { users: [], branches: [], departments: [], masters: [] };
const NUMBER_TYPES = new Set(["number", "currency", "rating"]);
const SELECT_TYPES = new Set(["select", "branch_dropdown", "department_dropdown"]);
const LAYOUT_TYPES = new Set(["section_header", "divider"]);
const OPTION_ROW = "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-task-border bg-task-bg px-3.5 py-2.5 text-[15px] text-task-text transition hover:border-gold/50 has-[:checked]:border-gold has-[:checked]:bg-gold/10 has-[:checked]:font-medium has-[:disabled]:cursor-not-allowed sm:text-sm [&>input]:size-5 [&>input]:shrink-0 [&>input]:accent-gold";
/** The UI-only dropdown value for "Other"; the stored answer is always the typed text. */
const OTHER_CHOICE = "__other__";
const byLabel = <T extends { label: string }>(items: readonly T[]) => [...items].sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));

/** The text box shown under a choice question once "Other" is picked. */
function OtherAnswerInput({ disabled, label, onChange, value, inputRef }: { disabled: boolean; label: string; onChange: (value: string) => void; value: string; inputRef?: (node: HTMLInputElement | null) => void }) {
  return <input aria-label={`${label}: your own answer`} autoComplete="off" className="field mt-2" disabled={disabled} enterKeyHint="done" maxLength={FORM_OTHER_MAX_LENGTH} onChange={(event) => onChange(event.target.value)} placeholder="Type your answer" ref={inputRef} type="text" value={value} />;
}

/** The question text: readable sentence case, with a visible marker for required answers. */
function QuestionText({ field, id }: { field: FormFieldDefinition; id?: string }) {
  return <span className="question-label" id={id}>{field.label}{field.required ? <span aria-hidden="true" className="ml-1 text-danger">*</span> : null}</span>;
}

/** What a Workflow Test Studio form answers instead of an upload (0687): the test area makes a stand-in record, no file is sent. */
const TEST_FILE = "test-file";
/** A file field's answer is the id of a row already registered via `register_form_upload` — the upload happens up front, ahead of the eventual `onSubmit`. */
function FileFieldControl({ preview = false, testing = false, describedBy, disabled, field, labelledBy, onChange, registerRef, templateId, value }: { describedBy?: string | undefined; disabled: boolean; field: FormFieldDefinition; labelledBy: string; onChange: (value: FormAnswer) => void; registerRef: (node: HTMLElement | null) => void; templateId?: string | undefined; value: FormAnswer | undefined; preview?: boolean; testing?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileId = typeof value === "string" && value ? value : null;

  if (preview) return <Notice>Uploads are disabled in preview.</Notice>;
  if (testing) return <label className="flex min-h-11 items-center gap-2 text-sm text-task-text"><input aria-describedby={describedBy} checked={fileId !== null} className="size-4 accent-gold" disabled={disabled} onChange={(event) => onChange(event.target.checked ? TEST_FILE : "")} ref={registerRef} type="checkbox" />Attach a stand-in file</label>;
  if (!templateId) return <Notice>File upload isn't available until the form is saved.</Notice>;

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setUploading(true); setError(null);
    try { const uploaded = await uploadFormFile(templateId, field.key, file); setName(uploaded.name); onChange(uploaded.id); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Upload failed"); }
    finally { setUploading(false); }
  };
  const view = async () => {
    if (!fileId) return;
    setViewing(true); setError(null);
    try { window.open(await signedFormFileUrl(fileId), "_blank", "noopener"); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not open file"); }
    finally { setViewing(false); }
  };

  return <div className="flex flex-col gap-2">
    {fileId
      ? <div className="flex flex-wrap items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-task-text">
          <Paperclip aria-hidden="true" className="size-4 shrink-0 text-success" />
          <span className="min-w-0 flex-1 break-words">{name ?? "File uploaded"}</span>
          <Button disabled={viewing} onClick={() => void view()} type="button" variant="secondary">{viewing ? "Opening..." : "View"}</Button>
          {!disabled ? <Button onClick={() => { onChange(""); setName(null); }} type="button" variant="ghost">Replace</Button> : null}
        </div>
      : disabled ? <span className="text-sm text-soft-grey">No file uploaded</span>
      : <>
          <input accept="image/jpeg,image/png,image/webp,application/pdf" aria-describedby={describedBy} aria-labelledby={labelledBy} className="block w-full text-sm text-task-text file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-lg file:border-0 file:bg-gold file:px-4 file:text-sm file:font-semibold file:text-on-gold" disabled={uploading} onChange={(event) => void onFile(event)} ref={registerRef} type="file" />
          <span className="text-xs text-task-text-muted">Photo (JPG, PNG, WebP) or PDF.</span>
        </>}
    {uploading ? <span className="text-xs text-task-text-muted" role="status">Uploading...</span> : null}
    {error ? <span className="text-sm text-danger">{error}</span> : null}
  </div>;
}

const TEST_SERVICES: FormCrmServices = { lookup: async () => null, upload: async (_field, file) => ({ path: TEST_FILE, clientId: "", fileName: file.name, mimeType: file.type }), remove: async () => undefined };

export function FormRenderer({ definition, dynamicOptions = EMPTY_OPTIONS, extraAction, initialAnswers = {}, onAnswersChange, onSubmit, preview = false, readOnly = false, testing = false, submitLabel = "Submit form", templateId, crm: crmProp, call, openingSources, customerStore }: { definition: FormTemplateDefinition; /** The call that opened this form (after-call sheet, 0624): its number and the client's name. */ call?: Readonly<{ phone: string | null; clientName: string | null }> | undefined; /** Which source each question opens with for this call (callFormSources). */ openingSources?: Readonly<Record<string, FormPrefill>> | undefined; /** The CRM whose customers the "Verify customer" box reads (a call's CRM); the page's CRM otherwise. */ customerStore?: CrmStore | undefined; /** Called after each change people make (not on opening), e.g. to save a draft. */ onAnswersChange?: ((answers: FormAnswers) => void) | undefined; /** The final button, e.g. "Register client". */ submitLabel?: string; /** CRM forms only: lookups, branch lists and CRM uploads (CRM Form Settings). */ crm?: FormCrmServices | undefined; dynamicOptions?: DynamicOptions; /** One more button for the bottom bar, kept within thumb reach (for example "Earlier answers"). */ extraAction?: ReactNode; initialAnswers?: FormAnswers; onSubmit?: (answers: FormAnswers) => Promise<void | boolean>; preview?: boolean; readOnly?: boolean; /** Workflow Test Studio: nothing is uploaded, looked up in CRM or verified. */ testing?: boolean; templateId?: string }) {
  const uid = useId();
  // Client lookups everywhere for people with CRM access; a form CRM opens brings its own services.
  const appCrm = useFormCrmServices();
  const crm = testing ? TEST_SERVICES : crmProp ?? appCrm;
  // Migration 0529: people allowed to verify customers can record a check under a customer phone question; it is saved after the form.
  const auth = useOptionalAuth();
  const canVerify = Boolean(crm && !testing && !preview && !readOnly && auth?.access && hasPermission(auth.access, "customers.verify"));
  const [checks, setChecks] = useState<Readonly<Record<string, CustomerFormCheck | null>>>({});
  const [checkWarning, setCheckWarning] = useState<string | null>(null);
  // CRM photo questions outside CRM (migration 0399): photos upload to the form's private
  // storage like a file question; CRM's own forms keep sending them to CRM documents.
  const photoServices = useMemo<FormCrmServices | undefined>(() => {
    if (crm?.upload && crm.remove) return crm;
    if (!templateId || preview || readOnly) return crm;
    return {
      lookup: crm?.lookup ?? (async () => null),
      upload: async (fieldKey, file, options) => {
        const uploaded = await uploadFormFile(templateId, fieldKey, file, { video: options.video });
        return { path: uploaded.id, clientId: "", fileName: uploaded.name, mimeType: file.type };
      },
      // An unused upload stays private to its uploader and is never linked to a submission.
      remove: async () => undefined,
    };
  }, [crm, preview, readOnly, templateId]);
  const profileBranch = auth?.branch;
  // What the form may open with (0624): the signed-in person as the form lists them, its branches, and the call.
  const openingContext: FormOpeningContext = {
    person: (() => { const me = dynamicOptions.users.find((user) => user.id === auth?.profile?.id); return me ? { ...me } : undefined; })(),
    branches: dynamicOptions.branches, call, sources: openingSources,
  };
  const openingAnswers = () => openingFormAnswers(readOnly || preview ? [] : definition.fields, initialAnswers, dynamicOptions.masters,
    profileBranch?.id === auth?.profile?.branch_id ? profileBranch ?? undefined : undefined, new Date(), openingContext);
  const [answers, setAnswers] = useState(openingAnswers);
  // The name a call filled belongs to the call's number: a new number clears it while nobody has changed it (0624).
  const callNameLink = useRef<{ phoneKey: string; nameKey: string; name: FormAnswer } | null>(null);
  if (callNameLink.current === null && call && !readOnly && !preview) {
    const phoneField = definition.fields.find((field) => formOpeningSource(field, openingContext) === "call_phone");
    const nameField = definition.fields.find((field) => formOpeningSource(field, openingContext) === "call_client_name");
    const name = nameField ? answers[nameField.key] : undefined;
    callNameLink.current = phoneField && nameField && name !== undefined && !Object.hasOwn(initialAnswers, nameField.key) ? { phoneKey: phoneField.key, nameKey: nameField.key, name } : { phoneKey: "", nameKey: "", name: "" };
  }
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);
  const [stepKey, setStepKey] = useState<string | null>(null);
  /** Questions where "Other" is picked but nothing is typed yet. */
  const [otherOpen, setOtherOpen] = useState<Readonly<Record<string, boolean>>>({});
  const [selectedUserNames, setSelectedUserNames] = useState<ReadonlyMap<string, string>>(new Map());
  const otherInputs = useRef(new Map<string, HTMLInputElement>());
  const fieldRefs = useRef(new Map<string, HTMLElement>());
  /** CRM photo uploads still in progress; the form waits for them before submitting. */
  const [uploadsBusy, setUploadsBusy] = useState(0);
  /** Questions a CRM lookup filled (client history, pincode); editing one clears its mark. */
  const [autoFilled, setAutoFilled] = useState<ReadonlySet<string>>(new Set());
  const autoFilledRef = useRef<ReadonlySet<string>>(new Set());
  const formRef = useRef<HTMLFormElement>(null);
  // Dropdown Master questions store only a reference; resolve it for rendering
  // and validation so every option field behaves identically here.
  const resolved = useMemo(() => resolveFormOptions(definition, dynamicOptions.masters), [definition, dynamicOptions.masters]);
  const normalized = useMemo(() => normalizeFormAnswers(resolved, answers), [answers, resolved]);
  const sections = useMemo(() => visibleFormSections(resolved, answers), [answers, resolved]);
  const visibleKeys = useMemo(() => new Set(sections.flatMap(({ fields }) => fields.map((field) => field.key))), [sections]);
  const navigation = useMemo(() => evaluateFormNavigation(resolved, answers, stepKey ?? undefined), [resolved, answers, stepKey]);
  const progress = useMemo(() => formCompletionProgress(resolved, answers), [answers, resolved]);
  const stepped = formUsesSteps(resolved) && !readOnly;
  const activeStep = stepped ? sections.find(({ section }) => section.key === stepKey) ?? sections[0] : undefined;
  const currentStepKey = activeStep?.section.key;
  const stepIndex = activeStep ? sections.findIndex(({ section }) => section.key === activeStep.section.key) : -1;
  const nextStepKey = currentStepKey ? nextFormStepKey(resolved, answers, currentStepKey) : undefined;
  const previousStepKey = currentStepKey ? previousFormStepKey(resolved, answers, currentStepKey) : undefined;
  // An unanswered branching question means the next step is not known yet; that is not the last step.
  const finalStep = currentStepKey ? isFinalFormStep(resolved, answers, currentStepKey) : true;
  const renderedSections = stepped ? activeStep ? [activeStep] : [] : sections;
  const showSectionTitles = (resolved.sections?.length ?? 0) > 1;
  const branchFieldKey = useMemo(() => resolved.fields.find((field) => field.type === "branch_dropdown")?.key, [resolved]);
  const lookups = useMemo(() => ({
    users: new Map([...dynamicOptions.users.map((item) => [item.id, item.label] as const), ...selectedUserNames]),
    branches: new Map(dynamicOptions.branches.map((item) => [item.id, item.label])),
    departments: new Map(dynamicOptions.departments.map((item) => [item.id, item.label])),
  }), [dynamicOptions, selectedUserNames]);
  // People, branches and departments are always listed A to Z, whatever order they were loaded in.
  const sorted = useMemo(() => ({ users: byLabel(dynamicOptions.users), branches: byLabel(dynamicOptions.branches), departments: byLabel(dynamicOptions.departments) }), [dynamicOptions]);
  const optionsFor = (type: string) => type === "branch_dropdown" ? sorted.branches : type === "department_dropdown" ? sorted.departments.filter((item) => !branchFieldKey || !answers[branchFieldKey] || item.branchId === answers[branchFieldKey]) : [];
  const openOther = (key: string, open: boolean) => {
    setOtherOpen((current) => ({ ...current, [key]: open }));
    if (open) requestAnimationFrame(() => otherInputs.current.get(key)?.focus());
  };
  const otherRef = (key: string) => (node: HTMLInputElement | null) => { if (node) otherInputs.current.set(key, node); else otherInputs.current.delete(key); };
  // When "Other" is picked, a missing-answer error focuses its text box, not the first listed choice.
  const otherFocusRef = (key: string) => (node: HTMLInputElement | null) => { otherRef(key)(node); if (node) fieldRefs.current.set(key, node); };

  // Report changes (not the opening answers) so a caller can keep a draft.
  const reportedAnswers = useRef(answers);
  const onAnswersChangeRef = useRef(onAnswersChange);
  onAnswersChangeRef.current = onAnswersChange;
  useEffect(() => {
    if (preview || readOnly || reportedAnswers.current === answers) return;
    reportedAnswers.current = answers;
    onAnswersChangeRef.current?.(answers);
  }, [answers, preview, readOnly]);

  // A live preview follows an editor: sample answers the edited Form can no longer
  // hold (a removed question or choice, a changed type) are dropped.
  useEffect(() => { if (preview) setAnswers((current) => reconcileFormPreviewAnswers(resolved, current) as Record<string, FormAnswer>); }, [preview, resolved]);

  // A new step starts at its first question, not wherever the last one was scrolled to.
  const firstStepRender = useRef(true);
  useEffect(() => {
    if (!stepped) return;
    if (firstStepRender.current) { firstStepRender.current = false; return; }
    formRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [currentStepKey, stepped]);

  const set = (key: string, value: FormAnswer) => {
    setPreviewChecked(false);
    setAutoFilled((current) => { if (!current.has(key)) return current; const next = new Set(current); next.delete(key); autoFilledRef.current = next; return next; });
    const link = callNameLink.current;
    const phoneChanged = Boolean(link?.nameKey) && link?.phoneKey === key && answersRef.current[key] !== value;
    // Once the number changes or the name is edited, the name is the person's own answer.
    if (phoneChanged || (link?.nameKey && link.nameKey === key)) callNameLink.current = { phoneKey: "", nameKey: "", name: "" };
    setAnswers((current) => {
      const next = updateVisibleFormAnswers(resolved, current, key, value, initialAnswers);
      return phoneChanged && link && next[link.nameKey] === link.name ? updateVisibleFormAnswers(resolved, next, link.nameKey, "", initialAnswers) : next;
    });
    setFieldErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current }; delete next[key]; return next;
    });
    setError(null);
  };
  const showIssues = (issues: readonly FormValidationIssue[], fallback: string) => {
    const byField: Record<string, string> = {};
    for (const issue of issues) if (issue.fieldKey && byField[issue.fieldKey] === undefined) byField[issue.fieldKey] = issue.message;
    const issue = issues.find((item) => item.fieldKey && fieldRefs.current.has(item.fieldKey)) ?? issues[0];
    const others = Object.keys(byField).length - 1;
    setFieldErrors(byField);
    setError(issue ? `${issue.message}${others > 0 ? ` — ${others} more ${others === 1 ? "answer needs" : "answers need"} attention below.` : ""}` : fallback);
    requestAnimationFrame(() => { if (issue?.fieldKey) fieldRefs.current.get(issue.fieldKey)?.focus(); });
  };
  const goToStep = (key: string) => { setError(null); setFieldErrors({}); setStepKey(key); };
  const advance = () => {
    if (!currentStepKey) return;
    const result = validateFormStep(resolved, answers, currentStepKey);
    if (!result.valid) { showIssues(result.issues, "Check this step"); return; }
    if (nextStepKey) goToStep(nextStepKey);
    else if (finalStep) void submitAnswers();
    else setError("Choose an answer to continue.");
  };
  const register = (key: string) => (node: HTMLElement | null) => { if (node) fieldRefs.current.set(key, node); else fieldRefs.current.delete(key); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (stepped && currentStepKey && !finalStep) { advance(); return; }
    void submitAnswers();
  };
  const submitAnswers = async () => {
    if (uploadsBusy > 0) { setError("Wait for the photos to finish uploading."); return; }
    const result = validateCompleteForm(resolved, answers);
    if (!result.valid) { showIssues(result.issues, "Check the form"); return; }
    if (preview) { setError(null); setFieldErrors({}); setPreviewChecked(true); return; }
    if (!onSubmit) return;
    setBusy(true); setError(null); setFieldErrors({});
    try {
      if (await onSubmit(normalized) !== false) {
        setSuccess(true);
        // The form is saved; checks chosen in it are recorded next. A failed check never undoes the form.
        // The same customer and number asked twice in one form is recorded once.
        const chosen = uniqueFormChecks(Object.entries(checks).filter((entry): entry is [string, CustomerFormCheck] => entry[1] !== null && visibleKeys.has(entry[0])).map(([, check]) => check));
        const failed: string[] = [];
        for (const check of chosen) {
          try { await verifyCustomerInForm(check.clientId, check.phone, check.outcome, check.fields, check.note.trim() || null, templateId ?? null, customerStore); }
          catch (caught) { failed.push(caught instanceof Error ? caught.message : "unknown error"); }
        }
        if (failed.length) {
          const warning = `The form is saved, but ${failed.length === chosen.length ? "the customer check" : `${failed.length} of ${chosen.length} customer checks`} could not be recorded: ${failed.join("; ")}. Record it on the customer's page.`;
          setCheckWarning(warning);
          // The form may close as soon as it is saved: the notice outlives it.
          toast.warning(warning);
        }
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Submission failed"); } finally { setBusy(false); }
  };

  // CRM lookups (client history by mobile, address by pincode) fill other questions as people type.
  const lookupFields = useMemo(() => crm ? resolved.fields.filter((field) => isClientPhoneQuestion(field) || isPincodeQuestion(field)) : [], [crm, resolved]);
  const lookedUp = useRef(new Map<string, string>());
  // The latest answers, so a lookup that comes back after the number changed is ignored (0560).
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const [foundClients, setFoundClients] = useState<Readonly<Record<string, string>>>({});
  const canOpenClient = Boolean(auth?.access && hasPermission(auth.access, "crm.version_two"));
  useEffect(() => {
    if (!crm || readOnly || preview || !lookupFields.length) return;
    const timers: number[] = [];
    for (const field of lookupFields) {
      const raw = answers[field.key];
      const text = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
      const kind = isClientPhoneQuestion(field) ? "client_phone" as const : "pincode" as const;
      const ready = kind === "pincode" ? /^\d{6}$/.test(text) : isCompletePhone(text);
      if (!ready || lookedUp.current.get(field.key) === text) continue;
      timers.push(window.setTimeout(() => {
        lookedUp.current.set(field.key, text);
        void crm.lookup(kind, text).then((found) => {
          const now = answersRef.current[field.key];
          const nowText = typeof now === "string" ? now.trim() : typeof now === "number" ? String(now) : "";
          if (nowText !== text) return;
          if (kind === "client_phone") setFoundClients((current) => {
            const next = { ...current };
            if (found?.clientCode) next[field.key] = found.clientCode; else delete next[field.key];
            return next;
          });
          if (!found) return;
          // CRM's own links first, then every other question that asks for a known detail.
          const locationKeys = new Set(resolved.fields.filter(field => field.validation?.location && field.validation.location.kind !== "india_pin").map(field => field.key));
          const fill = Object.fromEntries(Object.entries({
            ...clientDetailsForForm(resolved.fields, found.details ?? {}), ...(found.byQuestion ?? {}),
          }).filter(([key]) => !locationKeys.has(key)));
          const filled: string[] = [];
          setAnswers((current) => {
            let next: Record<string, FormAnswer> = current;
            for (const [key, shown] of Object.entries(fill)) {
              const target = resolved.fields.find((item) => item.key === key);
              if (!target || key === field.key || !shown.trim() || LAYOUT_TYPES.has(target.type) || target.type === "repeat" || target.type === "crm_photo" || target.type === "file") continue;
              // Never overwrite what the person typed; refresh what an earlier lookup filled.
              const existing = next[key];
              if (existing !== undefined && existing !== "" && !(Array.isArray(existing) && existing.length === 0) && !autoFilledRef.current.has(key)) continue;
              const value: FormAnswer = target.type === "select" || target.type === "radio" ? formChoiceValueFromText(target.options, shown)
                : target.type === "multiselect" || (target.type === "checkbox" && target.options?.length) ? shown.split(",").map((part) => formChoiceValueFromText(target.options, part)).filter(Boolean)
                : target.type === "number" || target.type === "currency" ? Number(shown) : shown;
              next = updateVisibleFormAnswers(resolved, next, key, value, initialAnswers) as Record<string, FormAnswer>;
              filled.push(key);
            }
            return next;
          });
          setAutoFilled((current) => { const nextSet = new Set([...current, ...filled]); autoFilledRef.current = nextSet; return nextSet; });
        }).catch(() => undefined);
      }, 350));
    }
    return () => { for (const timer of timers) window.clearTimeout(timer); };
  }, [answers, crm, initialAnswers, lookupFields, preview, readOnly, resolved]);

  const renderField = (field: FormFieldDefinition) => {
    const question = renderQuestion(field);
    // An existing CRM V2 customer (0560): their Client 360 opens in a new tab, so the form keeps its answers.
    const found = isClientPhoneQuestion(field) ? foundClients[field.key] : undefined;
    const element = found && canOpenClient ? (
      <div key={field.key}>
        {question}
        <p className="-mt-2 mb-3 text-xs text-task-text-muted">
          Existing CRM V2 customer {found} ·{" "}
          <a className="font-semibold text-task-text underline underline-offset-2" href={crmCustomerPath(found)} rel="noopener" target="_blank">Open Client 360</a>
        </p>
      </div>
    ) : question;
    if (!canVerify || !isClientPhoneQuestion(field)) return element;
    const raw = answers[field.key];
    const phoneText = typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "";
    return (
      <div key={field.key}>
        {element}
        <CustomerVerifyInForm disabled={busy || success} store={customerStore} onChange={(next) => setChecks((current) => current[field.key] === next ? current : { ...current, [field.key]: next })} phone={phoneText} value={checks[field.key] ?? null} />
      </div>
    );
  };
  const renderQuestion = (field: FormFieldDefinition) => {
    if (field.type === "section_header") return <h3 className="px-1 pt-2 text-lg font-extrabold tracking-[-0.02em] text-gold-secondary" key={field.key}>{field.label}</h3>;
    if (field.type === "divider") return <hr className="border-gold/20" key={field.key} />;
    const value = answers[field.key]; const disabled = readOnly || field.editable === false;
    const invalid = fieldErrors[field.key];
    const labelId = `${uid}-${field.key}-label`; const helpId = `${uid}-${field.key}-help`; const errorId = `${uid}-${field.key}-error`;
    const describedBy = [field.helperText ? helpId : null, invalid ? errorId : null].filter(Boolean).join(" ") || undefined;
    const aria = { "aria-describedby": describedBy, "aria-invalid": invalid ? true : undefined, "aria-required": field.required ? true : undefined } as const;
    const helper = field.helperText ? <span className="mb-2 block text-sm text-task-text-muted" id={helpId}>{field.helperText}</span> : null;
    const errorText = invalid ? <span className="mt-1.5 block text-sm font-medium text-danger" id={errorId}>{invalid}</span> : null;
    // Each question is its own card, so a long form reads as one clear question at a time on a phone.
    const shell = (content: ReactNode) => <div className={cn("scroll-mt-24 ds-card p-4 transition-colors sm:p-5", invalid && "border-danger/60 bg-danger/5")} key={field.key}>{content}</div>;

    if (field.type === "repeat") return shell(<fieldset aria-describedby={describedBy} className="space-y-2"><legend className="mb-1"><QuestionText field={field} id={labelId} /></legend>{helper}
      <RepeatField disabled={disabled} field={field} labelId={labelId} onChange={(next) => set(field.key, next)} registerRef={register(field.key)} value={value} />{errorText}
    </fieldset>);
    if (field.type === "crm_photo") return shell(<div><QuestionText field={field} id={labelId} />{helper}
      <CrmPhotoField crm={photoServices} describedBy={describedBy} disabled={disabled || preview} field={field} onBusyChange={(busy) => setUploadsBusy((count) => Math.max(0, count + (busy ? 1 : -1)))} onChange={(next) => set(field.key, next)} registerRef={register(field.key)} value={value} />{errorText}
    </div>);
    // Every Users question starts with its configured list and offers broader choices.
    if (field.type === "user_dropdown") return shell(<div><QuestionText field={field} id={labelId} />{helper}
      <FormUserField departmentNames={lookups.departments} describedBy={describedBy} disabled={disabled} field={field} labelledBy={labelId} onChange={(next) => set(field.key, next)} onPick={(person) => setSelectedUserNames((current) => new Map(current).set(person.id, person.label))} options={sorted.users} preview={preview} registerRef={register(field.key)} templateId={templateId} value={typeof value === "string" ? value : ""} />{errorText}
    </div>);
    const location = field.validation?.location;
    if (location && location.kind !== "india_pin") return shell(<div>
      <span className="mb-1.5 block"><QuestionText field={field} id={labelId} /></span>{helper}
      <FormLocationField describedBy={describedBy} disabled={disabled} invalid={!!invalid} kind={location.kind}
        labelledBy={labelId} onChange={next => set(field.key, next)} registerRef={register(field.key)}
        required={field.required === true} scope={formLocationScope(field, resolved.fields, answers)}
        value={typeof value === "string" ? value : ""} />
      {errorText}
    </div>);
    const crmChoices = field.type === "text" ? crm?.choices?.(field.key) ?? null : null;
    if (crmChoices) return shell(<label className="block"><span className="mb-1.5 block"><QuestionText field={field} /></span>{helper}
      <CrmChoiceField aria={aria} choices={crmChoices} disabled={disabled} onChange={(next) => set(field.key, next)} registerRef={register(field.key)} value={value} />{errorText}
    </label>);
    if (field.type === "file") return shell(<div><QuestionText field={field} id={labelId} />{helper}
      <FileFieldControl preview={preview} testing={testing} describedBy={describedBy} disabled={disabled} field={field} labelledBy={labelId} onChange={(next) => set(field.key, next)} registerRef={register(field.key)} templateId={templateId} value={answers[field.key]} />{errorText}
    </div>);
    const dynamic = optionsFor(field.type); const staticOptions = field.options ?? [];
    const checkboxOptions = staticOptions.length ? staticOptions : dynamic.map((option) => ({ value: option.id, label: option.label }));
    // Multi-answer questions are a tappable list on every device: a native multi-select is unusable on Android.
    if ((field.type === "checkbox" && checkboxOptions.length) || field.type === "multiselect") {
      const selected = Array.isArray(value) ? value : [];
      const choices = field.type === "multiselect" ? staticOptions : checkboxOptions;
      const allowsOther = formFieldAllowsOther({ ...field, options: choices });
      const listed = new Set(choices.map((option) => option.value));
      const typed = allowsOther ? selected.find((item) => !listed.has(item)) ?? "" : "";
      const otherChecked = allowsOther && (!!typed || otherOpen[field.key] === true);
      const withTyped = (text: string) => [...selected.filter((item) => listed.has(item)), ...(text.trim() ? [text] : [])];
      return shell(<fieldset aria-describedby={describedBy} className="space-y-2"><legend className="mb-1"><QuestionText field={field} /></legend>{helper}
        <p className="text-xs text-task-text-muted">Choose all that apply.</p>
        <div className="grid gap-2">{choices.map((option, index) => <label className={OPTION_ROW} key={option.value}><input checked={selected.includes(option.value)} disabled={disabled} onChange={(event) => set(field.key, event.target.checked ? [...selected, option.value] : selected.filter((item) => item !== option.value))} ref={index === 0 ? register(field.key) : undefined} type="checkbox" /><span className="min-w-0 break-words">{option.label}</span></label>)}
          {allowsOther ? <div><label className={OPTION_ROW}><input checked={otherChecked} disabled={disabled} onChange={(event) => { openOther(field.key, event.target.checked); if (!event.target.checked) set(field.key, withTyped("")); }} type="checkbox" /><span>Other</span></label>
            {otherChecked ? <OtherAnswerInput disabled={disabled} inputRef={otherFocusRef(field.key)} label={field.label} onChange={(text) => set(field.key, withTyped(text))} value={typed} /> : null}</div> : null}
        </div>{errorText}
      </fieldset>);
    }
    if (field.type === "rating") return shell(<fieldset aria-describedby={describedBy} className="space-y-2"><legend className="mb-1"><QuestionText field={field} /></legend>{helper}<RatingField disabled={disabled} label={field.label} onChange={(next) => set(field.key, next)} registerRef={register(field.key)} value={typeof value === "number" ? value : undefined} />{errorText}</fieldset>);
    const singleOther = (field.type === "radio" || field.type === "select") && formFieldAllowsOther(field);
    const typedSingle = singleOther && typeof value === "string" && value !== "" && !formOptionValues(staticOptions).includes(value) ? value : "";
    const otherChosen = singleOther && (!!typedSingle || otherOpen[field.key] === true);
    const otherText = otherChosen && typeof value === "string" ? value : "";
    const chooseListed = (next: string) => { if (otherOpen[field.key]) openOther(field.key, false); set(field.key, next); };
    if (field.type === "radio") return shell(<fieldset aria-describedby={describedBy} className="space-y-2"><legend className="mb-1"><QuestionText field={field} /></legend>{helper}
      <div className="grid gap-2">{staticOptions.map((option, index) => <label className={OPTION_ROW} key={option.value}><input checked={!otherChosen && value === option.value} disabled={disabled} name={`${uid}-${field.key}`} onChange={() => chooseListed(option.value)} ref={index === 0 ? register(field.key) : undefined} type="radio" /><span className="min-w-0 break-words">{option.label}</span></label>)}
        {singleOther ? <div><label className={OPTION_ROW}><input checked={otherChosen} disabled={disabled} name={`${uid}-${field.key}`} onChange={() => { openOther(field.key, true); set(field.key, ""); }} type="radio" /><span>Other</span></label>
          {otherChosen ? <OtherAnswerInput disabled={disabled} inputRef={otherFocusRef(field.key)} label={field.label} onChange={(text) => set(field.key, text)} value={otherText} /> : null}</div> : null}
      </div>{errorText}
    </fieldset>);

    const selectOptions = dynamic.length ? dynamic : staticOptions.map((option) => ({ id: option.value, label: option.label }));
    const onText = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => { const raw = event.target.value; set(field.key, NUMBER_TYPES.has(field.type) ? (raw === "" ? "" : Number(raw)) : raw); };
    const inputType = NUMBER_TYPES.has(field.type) ? "number" : field.type === "datetime" ? "datetime-local" : field.type === "phone" ? "tel" : field.type;
    const inputMode = location?.kind === "india_pin" ? "numeric" : field.type === "phone" ? "tel" : field.type === "email" ? "email" : NUMBER_TYPES.has(field.type) ? "decimal" : undefined;
    const textValue = typeof value === "string" || typeof value === "number" ? value : "";
    const control = field.type === "textarea" ? <textarea {...aria} className="field min-h-24" disabled={disabled} maxLength={field.validation?.maxLength} onChange={onText} placeholder={field.placeholder} ref={register(field.key)} rows={3} value={typeof value === "string" ? value : ""} />
      : SELECT_TYPES.has(field.type) ? <><select {...aria} className="field" disabled={disabled} onChange={(event) => { if (event.target.value === OTHER_CHOICE) { openOther(field.key, true); set(field.key, ""); } else chooseListed(event.target.value); }} ref={register(field.key)} value={otherChosen ? OTHER_CHOICE : typeof value === "string" ? value : ""}><option value="">Choose an answer</option>{selectOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}{singleOther ? <option value={OTHER_CHOICE}>Other (type your answer)</option> : null}</select>
        {otherChosen ? <OtherAnswerInput disabled={disabled} inputRef={otherFocusRef(field.key)} label={field.label} onChange={(text) => set(field.key, text)} value={otherText} /> : null}</>
      : field.type === "checkbox" ? <span className={OPTION_ROW}><input {...aria} checked={value === true} disabled={disabled} onChange={(event) => set(field.key, event.target.checked)} ref={register(field.key)} type="checkbox" /><span>{field.placeholder ?? "Yes"}</span></span>
      : field.type === "currency" ? <span className="relative block"><span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-task-text-muted">₹</span><input {...aria} className="field pl-7" disabled={disabled} inputMode="decimal" onChange={onText} placeholder={field.placeholder} ref={register(field.key)} step="any" type="number" value={textValue} /></span>
      : <input {...aria} autoComplete={field.type === "email" ? "email" : undefined} className="field" disabled={disabled} inputMode={inputMode} maxLength={location?.kind === "india_pin" ? 6 : field.validation?.maxLength} onChange={onText} placeholder={field.placeholder} ref={register(field.key)} step={NUMBER_TYPES.has(field.type) ? "any" : undefined} type={inputType} value={textValue} />;
    // Phone: country code + number. Not wrapped in <label>, which would name the country picker; the number is named by the question.
    if (field.type === "phone") return shell(<div><span className="mb-1.5 block"><QuestionText field={field} id={labelId} /></span>{helper}<FormPhoneInput disabled={disabled} inputProps={{ ...aria, "aria-labelledby": labelId, placeholder: field.placeholder }} inputRef={register(field.key)} label={field.label} onChange={(next) => set(field.key, next)} value={typeof value === "string" ? value : ""} />{autoFilled.has(field.key) ? <span className="mt-1.5 block text-xs font-medium text-gold-secondary">Auto-filled from client history — editable</span> : null}{errorText}</div>);
    return shell(<label className="block"><span className="mb-1.5 block"><QuestionText field={field} /></span>{helper}{control}{autoFilled.has(field.key) ? <span className="mt-1.5 block text-xs font-medium text-gold-secondary">Auto-filled from client history — editable</span> : null}{errorText}</label>);
  };

  const reviewRows = stepped && finalStep && stepIndex > 0
    ? sections.map(({ section, fields }) => ({ section, rows: fields.filter((field) => !LAYOUT_TYPES.has(field.type)).map((field) => ({ field, text: displayFormAnswer(field, answers[field.key], lookups) })) })).filter(({ rows }) => rows.length)
    : [];
  const requiredPercent = progress.requiredTotal ? Math.round((progress.requiredAnswered / progress.requiredTotal) * 100) : 0;

  return <form className="flex flex-col gap-5" onSubmit={submit} ref={formRef}>
    {preview ? <><Notice>Preview mode - nothing is saved.</Notice><details className="min-w-0 rounded-lg border border-task-border p-3"><summary className="cursor-pointer text-sm font-medium text-task-text">Routing simulation</summary><div className="mt-3 space-y-2 text-xs text-task-text-muted">
      {resolved.sections?.map(section => <p key={section.key}>{section.title}: {navigation.reachedSectionKeys.includes(section.key) ? "on selected path" : "skipped"}{section.rule ? ` - ${section.visibility === "unless" ? "hide when" : "eligible when"} ${describeFormRule(section.rule, key => resolved.fields.find(f => f.key === key)?.label ?? key)}` : section.visibility === "routed" ? " - routing only" : ""}</p>)}
      {navigation.routes.map((route, i) => <p key={i}>{route.name || (route.fieldKey ? resolved.fields.find(f => f.key === route.fieldKey)?.label : resolved.sections?.find(s => s.key === route.sectionKey)?.title)} -&gt; {route.target === "__submit__" ? "Submit form" : route.target === "__stage_end__" ? "End current form stage" : resolved.sections?.find(s => s.key === route.target)?.title ?? resolved.fields.find(f => "__question__:" + f.key === route.target)?.label ?? route.target}</p>)}
      <p>{navigation.submissionAllowed ? "The selected path ends with form submission." : "Waiting for a routing answer."}</p>
      {navigation.issues.map((issue, i) => <p className="text-danger" key={i}>{issue.message}</p>)}
      <Button type="button" variant="secondary" onClick={() => { setAnswers(openingAnswers()); setStepKey(null); setFieldErrors({}); setError(null); setPreviewChecked(false); }}>Reset simulation</Button>
    </div></details></> : null}
    {preview && previewChecked ? <Notice>Validation passed for this path. Nothing was saved.</Notice> : null}
    {resolved.fields.length === 0 ? <Notice tone="danger">This form version has no saved questions. Close it and edit the draft before publishing.</Notice> : null}
    {!readOnly && progress.requiredTotal > 0 ? <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-task-text-muted"><span>Questions marked <span className="text-danger">*</span> must be answered.</span><span className="tabular-nums">{progress.requiredAnswered} of {progress.requiredTotal} required answered</span></div>
      <div aria-label="Required questions answered" aria-valuemax={progress.requiredTotal} aria-valuemin={0} aria-valuenow={progress.requiredAnswered} className="h-1.5 overflow-hidden rounded-full bg-task-muted" role="progressbar"><div className="h-full rounded-full bg-gold transition-[width] duration-300" style={{ width: `${requiredPercent}%` }} /></div>
    </div> : null}
    {stepped && activeStep ? <nav aria-label="Form steps" className="space-y-2">
      <p className="text-sm font-semibold text-task-text" role="status">Step {stepIndex + 1}</p>
      {stepIndex > 0 ? <ol className="no-scrollbar scroll-x -mx-1 flex gap-2 px-1 pb-1">{sections.slice(0, stepIndex + 1).map(({ section }, index) => <li className="shrink-0" key={section.key}>
        {index < stepIndex
          ? <button aria-label={`Go back to step ${index + 1}: ${section.title}`} className="inline-flex min-h-9 max-w-[14rem] items-center gap-1.5 rounded-full border border-task-border bg-task-bg px-3 text-xs text-task-text-muted transition hover:border-gold/50 hover:text-task-text" disabled={busy || success} onClick={() => goToStep(section.key)} type="button"><Check aria-hidden="true" className="size-3.5 shrink-0 text-success" /><span className="truncate">{index + 1}. {section.title}</span></button>
          : <span aria-current="step" className="inline-flex min-h-9 max-w-[14rem] items-center rounded-full border border-gold/60 bg-gold/10 px-3 text-xs font-semibold text-task-text"><span className="truncate">{index + 1}. {section.title}</span></span>}
      </li>)}</ol> : null}
    </nav> : null}
    {renderedSections.map(({ section, fields }) => <section aria-label={section.title} key={section.key}>
      {showSectionTitles ? <header className="mb-3 px-1"><h3 className="text-lg font-extrabold tracking-[-0.02em] text-gold-secondary">{section.title}</h3>{section.description ? <p className="mt-0.5 text-sm text-task-text-muted">{section.description}</p> : null}</header> : null}
      <div className="flex flex-col gap-3">{fields.map(renderField)}</div>
    </section>)}
    {reviewRows.length ? <details className="rounded-xl border border-task-border bg-task-muted/40 p-3">
      <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-task-text">Check your answers before submitting</summary>
      <div className="mt-2 space-y-4">{reviewRows.map(({ section, rows }) => <div key={section.key}>
        <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semiboldr text-task-text-muted">{section.title}</h4>{section.key !== currentStepKey ? <Button className="min-h-9 px-2 text-xs" disabled={busy || success} onClick={() => goToStep(section.key)} type="button" variant="ghost">Change</Button> : null}</div>
        <dl className="mt-1 divide-y divide-task-border">{rows.map(({ field, text }) => <div className="grid gap-0.5 py-2 sm:grid-cols-[minmax(8rem,1fr)_2fr] sm:gap-3" key={field.key}><dt className="text-sm text-task-text-muted">{field.label}</dt><dd className={cn("min-w-0 whitespace-pre-wrap break-words text-sm", text ? "text-task-text" : "italic text-task-text-muted")}>{text || "Not answered"}</dd></div>)}</dl>
      </div>)}</div>
    </details> : null}
    {error ? <div aria-live="assertive" role="alert"><Notice tone="danger">{error}</Notice></div> : null}
    {success ? <Notice tone="success">Form submitted successfully.</Notice> : null}
    {success && checkWarning ? <Notice tone="danger">{checkWarning}</Notice> : null}
    {!readOnly && resolved.fields.length > 0 ? <div className="form-actions sticky z-10 -mx-1 mt-1 flex gap-2 border-t border-task-border bg-task-bg/95 px-1 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
      {extraAction}
      {stepped && previousStepKey ? <Button className="min-h-12 shrink-0" disabled={busy || success} onClick={() => goToStep(previousStepKey)} type="button" variant="secondary"><ChevronLeft aria-hidden="true" className="size-4" />Back</Button> : null}
      {/* Keep navigation separate: reusing Next as Submit can submit during the same native click. */}
      {stepped && (nextStepKey || !finalStep) ? <Button className="min-h-12 flex-1 sm:flex-none" disabled={busy || success} key="next" onClick={advance} type="button">Next<ChevronRight aria-hidden="true" className="size-4" /></Button>
        : <Button className="min-h-12 flex-1 sm:flex-none" disabled={busy || success} key="submit" type="submit">{busy ? "Submitting..." : preview ? "Test validation" : submitLabel}</Button>}
    </div> : null}
  </form>;
}
