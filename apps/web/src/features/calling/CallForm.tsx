import { useEffect, useState } from "react";
import type { FormTemplateDefinition } from "@jewelos/core";
import { loadFormDynamicOptions, loadTaskForms, submitForm } from "@/features/forms/api";
import { errorMessage } from "@/lib/format";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { FormRenderer } from "@/features/forms/FormRenderer";

type Loaded = Readonly<{ definition: FormTemplateDefinition; options: Awaited<ReturnType<typeof loadFormDynamicOptions>> }>;

/**
 * A calling list's Forms Library form, filled in after a call. It is submitted as a plain form submission (a form
 * that starts an FMS process is started from the Forms Library instead), recorded on the client by the form's own
 * customer questions; the after-call sheet links the submission to the call.
 */
export function CallForm({ templateId, onSubmitted }: { templateId: string; onSubmitted: (submissionId: string) => void }) {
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
  if (error) return <ErrorPanel message={error} />;
  if (!loaded) return <SkeletonRows label="Loading the form" rows={3} />;
  return (
    <FormRenderer definition={loaded.definition} dynamicOptions={loaded.options} submitLabel="Send form" templateId={templateId}
      onSubmit={async (answers) => { onSubmitted(await submitForm(templateId, answers)); }} />
  );
}
