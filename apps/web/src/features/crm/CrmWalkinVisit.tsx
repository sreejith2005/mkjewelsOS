import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import {
  CRM_V2_PATH, crmInteractionPath, crmCustomerPath, isCrmV2ClientCode, type FormTemplateDefinition,
} from "@jewelos/core";
import { clientDetailsForForm, formChoiceValueFromText, formCompletionProgress, resolveFormOptions } from "@jewelos/core";
import { crmLinkedQuestions } from "@jewelos/core/crmForms";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/features/customers/format";
import { BackButton, CrmPageHeader, EmptyState, Panel, Pill } from "@/features/customers/crmUi";
import { FormRenderer } from "@/features/forms/FormRenderer";
import type { loadFormDynamicOptions } from "@/features/forms/api";
import { CrmV2ClientContext } from "@/features/crmV2/CrmV2ClientContext";
import {
  loadCrmWalkinEntry, requestKey, saveCrmWalkinDraft, submitCrmWalkin,
  type CrmSubmitResult, type CrmWalkinEntryDetail,
} from "./api";
import { AppLink, ReadState, formatPhone, useCrmWorkspace, useServerRead } from "./CrmShared";
import { loadWalkinForm } from "./walkinFormCache";
import { CrmClientContext } from "./CrmClientContext";

type Answers = Record<string, unknown>;
type DraftState = "idle" | "restored" | "saving" | "saved" | "conflict" | "failed";
type FormOptions = Awaited<ReturnType<typeof loadFormDynamicOptions>>;

const DRAFT_DELAY_MS = 1500;

/**
 * One walk-in's visit form (owner brief 2026-12-07): the Forms Library form
 * CRM is bound to, rendered by FormRenderer, saved as a draft while it is
 * filled, and submitted once. The server records the form, the client and the
 * visit in one transaction; a repeated submit returns the first result.
 */
export function CrmWalkinVisit({ queueId, navigate, backPath = CRM_V2_PATH }: {
  queueId: string; navigate: (to: string) => void;
  /** Where "Walk-ins" goes back to: CRM's queue, or CRM V2's walk-in page. */
  backPath?: string;
}) {
  // The form is read alongside the entry, not after it: the workspace already names the bound form.
  const boundTemplate = useCrmWorkspace().info?.walkin_form.published_template_id ?? null;
  useEffect(() => { if (boundTemplate) loadWalkinForm(boundTemplate).catch(() => undefined); }, [boundTemplate]);
  const entryRead = useServerRead(() => loadCrmWalkinEntry(queueId), [queueId]);
  const entry = entryRead.data;
  const templateId = entry?.binding.published_template_id ?? null;
  const formRead = useServerRead(
    () => templateId && entry?.status === "pending" ? loadWalkinForm(templateId) : Promise.resolve(null),
    [templateId, entry?.status],
  );
  const back = <BackButton label="Walk-ins" onClick={() => navigate(backPath)} />;
  return (
    <div>
      <CrmPageHeader back={back} meta={entry ? [formatPhone(entry.phone), entry.branch, entry.client_code].filter(Boolean).join(" · ") : undefined} title={entry ? entry.client_name : "Walk-in"} />
      <ReadState error={entryRead.error} hasData={!!entry} label="Loading the walk-in" loading={entryRead.loading} onRetry={entryRead.reload}>
        {entry ? (
          entry.status === "completed" ? <Completed backPath={backPath} entry={entry} navigate={navigate} />
            : entry.status === "cancelled" ? <EmptyState title="This entry was cancelled">{entry.cancel_reason ?? ""}</EmptyState>
            : !entry.binding.configured || !templateId ? <EmptyState title="No walk-in form yet">A Super Admin chooses the Forms Library form under CRM V2 → Walk-in → Form setup.</EmptyState>
            : (
              <ReadState error={formRead.error} hasData={!!formRead.data} label="Loading the form" loading={formRead.loading} onRetry={formRead.reload}>
                {formRead.data ? (
                  <VisitForm backPath={backPath} definition={formRead.data[0].definition} entry={entry} navigate={navigate} onCompleted={entryRead.reload} options={formRead.data[1]} templateId={templateId} />
                ) : null}
              </ReadState>
            )
        ) : null}
      </ReadState>
    </div>
  );
}

// Question types a profile detail never fills.
const PREFILL_SKIP: ReadonlySet<string> = new Set(["repeat", "file", "crm_photo", "multiselect", "checkbox", "number", "currency"]);

function startingAnswers(entry: CrmWalkinEntryDetail, definition: FormTemplateDefinition): Answers {
  const keys = new Set(definition.fields.map((field) => field.key));
  const answers: Answers = {};
  // Answers kept from a draft, for questions that are still in the form.
  for (const [key, value] of Object.entries(entry.draft?.answers ?? {})) if (keys.has(key)) answers[key] = value;
  const map = entry.binding.field_map ?? {};
  const fill = (target: string, value: string) => {
    const key = crmLinkedQuestions(map, target)[0];
    if (key && keys.has(key) && (answers[key] === undefined || answers[key] === "")) answers[key] = value;
  };
  fill("primary_name", entry.client_name);
  fill("primary_phone", `+${entry.phone}`);
  // A returning CRM V2 customer (migration 0560): their stable profile details fill questions still
  // empty. The order is: saved draft, then what was typed at registration, then the profile. The
  // visit's own answers (status, products, remarks, files) are never copied from an earlier visit.
  const known = clientDetailsForForm(definition.fields, entry.prefill ?? {});
  for (const [key, shown] of Object.entries(known)) {
    const field = definition.fields.find((item) => item.key === key);
    if (!field || PREFILL_SKIP.has(field.type) || (answers[key] !== undefined && answers[key] !== "")) continue;
    answers[key] = field.type === "select" || field.type === "radio" ? formChoiceValueFromText(field.options, shown) : shown;
  }
  return answers;
}

function VisitForm({ entry, definition, templateId, options, navigate, onCompleted, backPath }: {
  entry: CrmWalkinEntryDetail; definition: FormTemplateDefinition; templateId: string; options: FormOptions;
  navigate: (to: string) => void; onCompleted: () => void; backPath: string;
}) {
  const initial = useMemo(() => startingAnswers(entry, definition), [entry, definition]);
  const formChanged = !!entry.draft && (entry.draft.template_id !== templateId || entry.draft.template_stamp !== entry.template_stamp);
  const version = useRef(entry.draft_version);
  const pendingAnswers = useRef<Answers | null>(null);
  const timer = useRef<number | null>(null);
  const submitting = useRef(false);
  const submitKey = useRef(requestKey());
  const [draft, setDraft] = useState<DraftState>(entry.draft ? "restored" : "idle");
  const [answersNow, setAnswersNow] = useState<Answers>(initial);
  const resolved = useMemo(() => resolveFormOptions(definition, options.masters), [definition, options.masters]);
  const progress = useMemo(() => formCompletionProgress(resolved, answersNow as never), [resolved, answersNow]);
  const percent = progress.questionTotal ? Math.round((progress.questionAnswered / progress.questionTotal) * 100) : 0;
  const [savedAt, setSavedAt] = useState<string | null>(entry.draft?.saved_at ?? null);
  const [result, setResult] = useState<CrmSubmitResult | null>(null);

  const saveDraft = useCallback(async () => {
    const answers = pendingAnswers.current;
    if (!answers || submitting.current) return;
    pendingAnswers.current = null;
    setDraft("saving");
    try {
      const saved = await saveCrmWalkinDraft(entry.id, templateId, answers, version.current);
      if (saved.result === "conflict") { setDraft("conflict"); return; }
      version.current = saved.version;
      setSavedAt(saved.saved_at);
      setDraft("saved");
    } catch {
      // The answers stay on screen; the next change tries again.
      pendingAnswers.current ??= answers;
      setDraft("failed");
    }
  }, [entry.id, templateId]);

  // Leaving the page or switching apps saves what is typed at once, so nothing waits on the timer.
  const saveNow = useCallback(() => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    void saveDraft();
  }, [saveDraft]);
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") saveNow(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", saveNow);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }, [saveNow]);

  const onChange = (answers: Answers) => {
    if (draft === "conflict") return;
    pendingAnswers.current = answers;
    setAnswersNow(answers);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void saveDraft(); }, DRAFT_DELAY_MS);
  };

  const onSubmit = async (answers: Answers) => {
    if (timer.current) window.clearTimeout(timer.current);
    submitting.current = true;
    try {
      const done = await submitCrmWalkin(entry.id, templateId, answers, submitKey.current);
      setResult(done);
      toast.success(`Visit of ${entry.client_name} recorded.`);
    } catch (caught) {
      submitting.current = false;
      const code = (caught as { code?: string } | null)?.code;
      if (code === "40001") throw new Error("The walk-in form was changed while you were filling it. Reload the page: your saved draft is kept.");
      throw new Error(errorMessage(caught));
    }
  };

  if (result) {
    return (
      <Panel title="Visit recorded">
        <p className="text-sm text-task-text">{entry.client_name} is saved{result.client_code ? <> as <AppLink href={crmCustomerPath(result.client_code)} navigate={navigate}>{result.client_code}</AppLink></> : null}.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {result.interaction_code ? <Button className="min-h-10" onClick={() => navigate(crmInteractionPath(result.interaction_code!, result.client_code))} variant="secondary">Open the visit</Button> : null}
          <Button className="min-h-10" onClick={() => navigate(backPath)}>Back to walk-ins</Button>
          <Button className="min-h-10" onClick={onCompleted} variant="ghost">Done</Button>
        </div>
      </Panel>
    );
  }

  const status = draft === "saving" ? "Saving…" : draft === "failed" ? "Not saved: check the connection" : draft === "restored" ? "Draft restored"
    : draft === "saved" ? "Draft saved" : draft === "conflict" ? "Saved by someone else" : "New visit";
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {entry.is_existing_client && entry.client_code ? <Pill tone="muted">Known client</Pill> : <Pill tone="gold">New client</Pill>}
          <Pill tone="neutral">{entry.assigned_name ? `CRM ${entry.assigned_name}` : "Unassigned"}</Pill>
          {entry.origin_interaction_code ? <Pill tone="muted">Shifted from <AppLink className="ml-1" href={crmInteractionPath(entry.origin_interaction_code, entry.client_code)} navigate={navigate}>{entry.origin_interaction_code}</AppLink></Pill> : null}
        </div>
        <div aria-label="Draft" className="rounded-lg border border-task-border bg-task-bg px-3 py-2" role="status">
          <p aria-live="polite" className="flex flex-wrap gap-x-2 text-xs font-semibold uppercase tracking-wide text-task-text-muted">
            <span className={cn(draft === "failed" || draft === "conflict" ? "text-danger" : draft === "restored" || draft === "saved" ? "text-gold" : undefined)}>{status}</span>
            <span aria-hidden>·</span><span>{percent}% complete</span>
            {savedAt ? <><span aria-hidden>·</span><span>Last saved {formatDateTime(savedAt)}</span></> : null}
          </p>
          <div aria-hidden className="mt-1.5 h-1 overflow-hidden rounded-full bg-task-muted"><div className="h-full rounded-full bg-gold transition-all motion-reduce:transition-none" style={{ width: `${percent}%` }} /></div>
          <p className="mt-1 text-xs text-task-text-muted">Every answer is saved as you type. Leave and come back any time from the walk-in queue; submit when the client leaves.</p>
        </div>
        {formChanged ? <Notice tone="task">The walk-in form changed after this draft was saved. Answers to questions still in the form are kept; check them before submitting.</Notice> : null}
        {draft === "conflict" ? <Notice tone="danger">Someone else saved this draft. Reload the page to see their answers before you continue.</Notice> : null}
        <FormRenderer
          definition={definition} dynamicOptions={options} initialAnswers={initial as never}
          onAnswersChange={(answers) => onChange(answers as Answers)} onSubmit={(answers) => onSubmit(answers as Answers)}
          submitLabel="Complete visit" templateId={templateId}
        />
      </div>
      {entry.is_existing_client && entry.client_code ? (
        <div className="order-first lg:sticky lg:top-20 lg:order-none">
          {/* A CRM V2 customer (MKV-) is read from CRM V2; the main database's page cannot see them. */}
          {isCrmV2ClientCode(entry.client_code) ? <CrmV2ClientContext clientCode={entry.client_code} /> : <CrmClientContext clientCode={entry.client_code} />}
        </div>
      ) : null}
    </div>
  );
}

function Completed({ entry, navigate, backPath }: { entry: CrmWalkinEntryDetail; navigate: (to: string) => void; backPath: string }) {
  return (
    <Panel title="Visit completed">
      <p className="text-sm text-task-text">Completed {entry.completed_at ? formatDateTime(entry.completed_at) : ""}{entry.assigned_name ? ` by ${entry.assigned_name}` : ""}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {entry.client_code ? <Button className="min-h-10" onClick={() => navigate(crmCustomerPath(entry.client_code!))} variant="secondary">Client profile</Button> : null}
        {entry.interaction_code ? <Button className="min-h-10" onClick={() => navigate(crmInteractionPath(entry.interaction_code!, entry.client_code))} variant="secondary">The visit</Button> : null}
        <Button className="min-h-10" onClick={() => navigate(backPath)}><ArrowLeft aria-hidden className="h-4 w-4" />Walk-ins</Button>
      </div>
    </Panel>
  );
}
