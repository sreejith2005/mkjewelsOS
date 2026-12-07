import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import {
  CRM_QUEUE_PATH, customerInteractionPath, customerProfilePath, type FormTemplateDefinition,
} from "@jewelos/core";
import { crmLinkedQuestions } from "@jewelos/core/crmForms";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDateTime } from "@/features/customers/format";
import { BackButton, CrmPageHeader, EmptyState, Panel, Pill } from "@/features/customers/crmUi";
import { FormRenderer } from "@/features/forms/FormRenderer";
import { loadFormDynamicOptions } from "@/features/forms/api";
import {
  loadCrmWalkinEntry, loadFormVersion, requestKey, saveCrmWalkinDraft, submitCrmWalkin,
  type CrmSubmitResult, type CrmWalkinEntryDetail,
} from "./api";
import { AppLink, ReadState, formatPhone, useServerRead } from "./CrmShared";

type Answers = Record<string, unknown>;
type DraftState = "idle" | "saving" | "saved" | "conflict" | "failed";
type FormOptions = Awaited<ReturnType<typeof loadFormDynamicOptions>>;

const DRAFT_DELAY_MS = 1500;

/**
 * One walk-in's visit form (owner brief 2026-12-07): the Forms Library form
 * CRM is bound to, rendered by FormRenderer, saved as a draft while it is
 * filled, and submitted once. The server records the form, the client and the
 * visit in one transaction; a repeated submit returns the first result.
 */
export function CrmWalkinVisit({ queueId, navigate }: { queueId: string; navigate: (to: string) => void }) {
  const entryRead = useServerRead(() => loadCrmWalkinEntry(queueId), [queueId]);
  const entry = entryRead.data;
  const templateId = entry?.binding.published_template_id ?? null;
  const formRead = useServerRead(
    () => templateId && entry?.status === "pending" ? Promise.all([loadFormVersion(templateId), loadFormDynamicOptions()]) : Promise.resolve(null),
    [templateId, entry?.status],
  );
  const back = <BackButton label="Queue" onClick={() => navigate(CRM_QUEUE_PATH)} />;
  return (
    <div>
      <CrmPageHeader back={back} meta={entry ? `${entry.client_name} · ${formatPhone(entry.phone)} · ${entry.branch}` : undefined} title={entry ? `Walk-in ${entry.token}` : "Walk-in"} />
      <ReadState error={entryRead.error} hasData={!!entry} label="Loading the walk-in" loading={entryRead.loading} onRetry={entryRead.reload}>
        {entry ? (
          entry.status === "completed" ? <Completed entry={entry} navigate={navigate} />
            : entry.status === "cancelled" ? <EmptyState title="This entry was cancelled">{entry.cancel_reason ?? ""}</EmptyState>
            : !entry.binding.configured || !templateId ? <EmptyState title="No walk-in form yet">A Super Admin chooses the Forms Library form under Client walk-in → Form setup.</EmptyState>
            : (
              <ReadState error={formRead.error} hasData={!!formRead.data} label="Loading the form" loading={formRead.loading} onRetry={formRead.reload}>
                {formRead.data ? (
                  <VisitForm definition={formRead.data[0].definition} entry={entry} navigate={navigate} onCompleted={entryRead.reload} options={formRead.data[1]} templateId={templateId} />
                ) : null}
              </ReadState>
            )
        ) : null}
      </ReadState>
    </div>
  );
}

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
  return answers;
}

function VisitForm({ entry, definition, templateId, options, navigate, onCompleted }: {
  entry: CrmWalkinEntryDetail; definition: FormTemplateDefinition; templateId: string; options: FormOptions;
  navigate: (to: string) => void; onCompleted: () => void;
}) {
  const initial = useMemo(() => startingAnswers(entry, definition), [entry, definition]);
  const formChanged = !!entry.draft && (entry.draft.template_id !== templateId || entry.draft.template_stamp !== entry.template_stamp);
  const version = useRef(entry.draft_version);
  const pendingAnswers = useRef<Answers | null>(null);
  const timer = useRef<number | null>(null);
  const submitting = useRef(false);
  const submitKey = useRef(requestKey());
  const [draft, setDraft] = useState<DraftState>("idle");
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

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const onChange = (answers: Answers) => {
    if (draft === "conflict") return;
    pendingAnswers.current = answers;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void saveDraft(); }, DRAFT_DELAY_MS);
  };

  const onSubmit = async (answers: Answers) => {
    if (timer.current) window.clearTimeout(timer.current);
    submitting.current = true;
    try {
      const done = await submitCrmWalkin(entry.id, templateId, answers, submitKey.current);
      setResult(done);
      toast.success(`${entry.token} completed.`);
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
        <p className="text-sm text-task-text">{entry.client_name} is saved{result.client_code ? <> as <AppLink href={customerProfilePath(result.client_code)} navigate={navigate}>{result.client_code}</AppLink></> : null}.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {result.interaction_code ? <Button className="min-h-10" onClick={() => navigate(customerInteractionPath(result.interaction_code!))} variant="secondary">Open the visit</Button> : null}
          <Button className="min-h-10" onClick={() => navigate(CRM_QUEUE_PATH)}>Back to the queue</Button>
          <Button className="min-h-10" onClick={onCompleted} variant="ghost">Done</Button>
        </div>
      </Panel>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {entry.is_existing_client && entry.client_code ? (
          <Pill tone="muted">Known client <AppLink className="ml-1" href={customerProfilePath(entry.client_code)} navigate={navigate}>{entry.client_code}</AppLink></Pill>
        ) : <Pill tone="gold">New number</Pill>}
        <Pill tone="neutral">{entry.assigned_name ? `CRM ${entry.assigned_name}` : "Unassigned"}</Pill>
        {entry.origin_interaction_code ? <Pill tone="muted">Shifted from <AppLink className="ml-1" href={customerInteractionPath(entry.origin_interaction_code)} navigate={navigate}>{entry.origin_interaction_code}</AppLink></Pill> : null}
        <span aria-live="polite" className="text-xs text-task-text-muted">
          {draft === "saving" ? "Saving draft…" : draft === "failed" ? "Draft not saved: check the connection." : savedAt ? `Draft saved ${formatDateTime(savedAt)}` : ""}
        </span>
      </div>
      {formChanged ? <Notice tone="task">The walk-in form changed after this draft was saved. Answers to questions still in the form are kept; check them before submitting.</Notice> : null}
      {draft === "conflict" ? <Notice tone="danger">Someone else saved this draft. Reload the page to see their answers before you continue.</Notice> : null}
      <FormRenderer
        definition={definition} dynamicOptions={options} initialAnswers={initial as never}
        onAnswersChange={(answers) => onChange(answers as Answers)} onSubmit={(answers) => onSubmit(answers as Answers)}
        submitLabel="Complete visit" templateId={templateId}
      />
    </div>
  );
}

function Completed({ entry, navigate }: { entry: CrmWalkinEntryDetail; navigate: (to: string) => void }) {
  return (
    <Panel title="Visit completed">
      <p className="text-sm text-task-text">Completed {entry.completed_at ? formatDateTime(entry.completed_at) : ""}{entry.assigned_name ? ` by ${entry.assigned_name}` : ""}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {entry.client_code ? <Button className="min-h-10" onClick={() => navigate(customerProfilePath(entry.client_code!))} variant="secondary">Client profile</Button> : null}
        {entry.interaction_code ? <Button className="min-h-10" onClick={() => navigate(customerInteractionPath(entry.interaction_code!))} variant="secondary">The visit</Button> : null}
        <Button className="min-h-10" onClick={() => navigate(CRM_QUEUE_PATH)}><ArrowLeft aria-hidden className="h-4 w-4" />Queue</Button>
      </div>
    </Panel>
  );
}
