import { useEffect, useMemo, useRef, useState } from "react";
import { callFormSources, callPhoneAnswer, formatPhone, phoneKey, type CallAutofillMapping, type CrmStore, type FormAnswers, type FormCrmServices, type FormTemplateDefinition } from "@jewelos/core";
import { loadFormDynamicOptions, loadTaskForms, submitForm } from "@/features/forms/api";
import { errorMessage } from "@/lib/format";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { FormRenderer } from "@/features/forms/FormRenderer";
import { useFormCrmServices } from "@/features/forms/crmServicesContext";

type Loaded = Readonly<{ definition: FormTemplateDefinition; options: Awaited<ReturnType<typeof loadFormDynamicOptions>> }>;

/** The call that opened the form: its number, the client's name it already shows, and its CRM. */
export type CallFormCall = Readonly<{ phone: string | null; clientName: string | null; store: CrmStore }>;

/**
 * A calling list's Forms Library form (or the linked interaction form), filled in after a call. It is submitted as a
 * plain form submission (a form that starts an FMS process is started from the Forms Library instead), recorded on the
 * client by the form's own customer questions; the after-call sheet links the submission to the call.
 *
 * Since 0624 it opens with the call's number, the client's name, the person's store and the person already answered
 * (each editable). Which question gets which comes from callFormSources: the question's own setting, the choices saved
 * for the linked form (`autofill`), then a safe suggestion.
 */
export function CallForm({ templateId, call, autofill, onSubmitted, onEdited }: {
  templateId: string; call: CallFormCall;
  /** Choices saved in Calls > Settings, only for the linked interaction form (a list's own form has none). */
  autofill?: CallAutofillMapping | undefined;
  onSubmitted: (submissionId: string) => void;
  /** The person changed an answer: leaving now would lose it. */
  onEdited?: ((edited: boolean) => void) | undefined;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([loadTaskForms([templateId], []), loadFormDynamicOptions()])
      .then(([forms, options]) => {
        const bundle = forms.bundles.find((item) => item.id === templateId);
        if (!live) return;
        if (!bundle) { setError("This form is no longer available."); return; }
        setLoaded({ definition: { name: bundle.name, description: bundle.description ?? undefined, sections: bundle.sections, fields: bundle.fields }, options });
      })
      .catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [templateId]);
  const sources = useMemo(() => loaded ? callFormSources(loaded.definition.fields, autofill) : undefined, [loaded, autofill]);
  // The call's name comes from the call itself; a client lookup would read the forms' CRM, not the call's (0624).
  // Pincode lookups do not depend on a CRM and stay.
  const appCrm = useFormCrmServices();
  const services = useMemo<FormCrmServices | undefined>(() => appCrm ? { ...appCrm, lookup: async (kind, value) => kind === "pincode" ? appCrm.lookup(kind, value) : null } : undefined, [appCrm]);
  // A number other than the call's is sent only when the person presses Send form again.
  const confirmedNumber = useRef<string | null>(null);
  const callNumber = callPhoneAnswer(call.phone);
  const phoneQuestion = sources ? Object.entries(sources).find(([, source]) => source === "call_phone")?.[0] : undefined;

  if (error) return <ErrorPanel message={error} />;
  if (!loaded) return <SkeletonRows label="Loading the form" rows={3} />;
  return (
    <FormRenderer call={{ phone: call.phone, clientName: call.clientName }} crm={services} customerStore={call.store} definition={loaded.definition}
      dynamicOptions={loaded.options} onAnswersChange={onEdited ? () => onEdited(true) : undefined} openingSources={sources} submitLabel="Send form" templateId={templateId}
      onSubmit={async (answers: FormAnswers) => {
        const typed = phoneQuestion ? answers[phoneQuestion] : undefined;
        if (callNumber && typeof typed === "string" && typed && phoneKey(typed) !== phoneKey(callNumber) && confirmedNumber.current !== typed) {
          confirmedNumber.current = typed;
          throw new Error(`This is not the call's number (${formatPhone(callNumber)}). Press Send form again to send ${formatPhone(typed)}.`);
        }
        onSubmitted(await submitForm(templateId, answers));
      }} />
  );
}
