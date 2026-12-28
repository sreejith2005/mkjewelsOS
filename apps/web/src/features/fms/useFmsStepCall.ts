// The form of an FMS step opens with what the call to its client already says (migration 0655): found when the form
// opens, when the person comes back from the phone, when the phone hands a call over and when an after-call sheet closes.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmsCallAnswers, type FmsStepCall, type FormAnswer, type FormAnswers, type FormFieldDefinition, type FormMasterOption } from "@jewelos/core";
import { loadFmsStepCall } from "@jewelos/data/fms/stepCall";
import { useCallSession } from "@/features/calling/callSession";

const answered = (value: FormAnswer | null | undefined) => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0);
const only = (answers: FormAnswers): Record<string, FormAnswer> => Object.fromEntries(Object.entries(answers).filter((entry): entry is [string, FormAnswer] => answered(entry[1])));
type Filled = Readonly<{ version: number; call: FmsStepCall; answers: Record<string, FormAnswer> }>;

export function useFmsStepCall({ stageId, open, fields, masters, base }: {
  stageId: string; open: boolean; fields: readonly FormFieldDefinition[] | undefined; masters: readonly FormMasterOption[];
  /** Answers the form already opens with (an uploaded row's); they win over the call's. */
  base: FormAnswers | undefined;
}) {
  const { round, sheet } = useCallSession();
  const sheetOpen = sheet !== null;
  const [call, setCall] = useState<FmsStepCall | null>(null);
  const [filled, setFilled] = useState<Filled | null>(null);
  /** What the person has changed in the form so far; null while they have changed nothing. */
  const typed = useRef<FormAnswers | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => { setCall(null); setFilled(null); typed.current = null; setTouched(false); }, [stageId, open]);
  useEffect(() => {
    if (!open || sheetOpen) return;
    let active = true;
    // The form works without it: a failed look-up fills nothing.
    const look = () => { void loadFmsStepCall(stageId).then((found) => { if (active) setCall(found); }).catch(() => undefined); };
    let timer: number | undefined;
    // Back from the phone: the call may still be on its way up.
    const onVisible = () => { if (document.visibilityState !== "visible") return; look(); window.clearTimeout(timer); timer = window.setTimeout(look, 5_000); };
    look();
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [open, round, sheetOpen, stageId]);

  const found = useMemo(() => open && call && fields ? fmsCallAnswers(fields, masters, call, new Date(), base ?? {}) : {}, [base, call, fields, masters, open]);
  const use = useCallback((from: FmsStepCall) => {
    // What the person typed stays; the call fills only the questions still empty.
    setFilled((current) => ({ version: (current?.version ?? 0) + 1, call: from, answers: { ...found, ...only(typed.current ?? {}) } }));
  }, [found]);
  const signature = JSON.stringify(found);
  const usedSignature = useRef("{}");
  useEffect(() => { if (!open) usedSignature.current = "{}"; }, [open, stageId]);
  useEffect(() => {
    if (!call || touched || signature === usedSignature.current) return;
    usedSignature.current = signature;
    use(call);
  }, [call, signature, touched, use]);

  const missing = touched && signature !== usedSignature.current && Object.keys(found).some((key) => !answered(typed.current?.[key]));
  return {
    /** Part of the form's key: it opens again when the call's answers come in. */
    version: filled?.version ?? 0,
    answers: filled ? { ...base, ...filled.answers } : base,
    /** The call the form was filled from, when it filled something. */
    source: filled && Object.keys(filled.answers).length > 0 ? filled.call : null,
    /** A call that came in after the person started typing: filled only when they ask. */
    offer: missing && call ? () => { usedSignature.current = signature; use(call); } : null,
    onAnswersChange: (answers: FormAnswers) => { typed.current = answers; if (!touched) setTouched(true); },
  };
}
