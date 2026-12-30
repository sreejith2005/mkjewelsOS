import { useCallback, useEffect, useState } from "react";
import { callPhoneChecks, callPhoneModel, callPhoneVerdicts, diagnosedFromHere, parseCallPhoneFacts, type PhoneCheckState, type DiagnosedPhone, type PhoneCheck } from "@jewelos/core";
import { loadDiagnosedPhones, loadMyCallPhone } from "@jewelos/data/customers/calling";
import { CheckCircle2, ChevronDown, CircleAlert, CircleHelp, RefreshCw, Smartphone, TriangleAlert, type IconType } from "@/components/icons";
import { Card, Chip, type Tone } from "@/components/kit";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { nativeCallsVersion } from "./nativeCalls";
import { callPhoneKind, readPhoneFacts, reportThisPhone, retryCallConnection } from "./phoneStatus";

const STATE: Readonly<Record<PhoneCheckState, readonly [Icon: IconType, ink: string, tone: Tone, name: string]>> = {
  ok: [CheckCircle2, "text-success", "green", "Working"], bad: [CircleAlert, "text-danger", "rose", "Not working"], warn: [TriangleAlert, "text-tint-amber-ink", "amber", "Look at this"], unknown: [CircleHelp, "text-task-text-muted", "slate", "Not known"],
};

/**
 * Call Diagnostics (owner 2026-12-30, migration 0668), for people who review calls: every phone with the app, with logging, calling and
 * recording judged apart, and in the Android app the phone in hand, checked live. No number of a client, no recording, no secret.
 */
export function CallDiagnosticsView({ me }: Readonly<{ me: string }>) {
  const read = useServerRead(loadDiagnosedPhones, []);
  const [all, setAll] = useState(false);
  const phones = read.data;
  const wrong = phones?.filter((phone) => callPhoneVerdicts(phone)[0]!.state === "bad") ?? [];
  const shown = all || !wrong.length ? phones ?? [] : wrong;
  const inApp = callPhoneKind() === "android_app";
  return (
    <div className="space-y-4" data-testid="call-diagnostics">
      {inApp ? <ThisPhone me={me} onChecked={read.reload} /> : null}
      <Card action={<Button className="min-h-11" disabled={read.loading} onClick={read.reload} type="button" variant="secondary"><RefreshCw aria-hidden className={cn("size-4", read.loading && "animate-spin motion-reduce:animate-none")} />{inApp ? "Refresh" : "Run Diagnostics"}</Button>} title="Phones">
        {!phones ? read.error ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /> : <SkeletonRows label="Checking the phones" rows={5} /> : <>
          {read.error ? <ErrorPanel message={read.error} /> : null}
          {wrong.length ? <Segmented label="Phones shown" onChange={(next) => setAll(next === "all")} options={[{ value: "wrong", label: "Not logging", count: wrong.length }, { value: "all", label: "All", count: phones.length }]} value={all ? "all" : "wrong"} /> : null}
          {shown.length ? <ul aria-label="Phones" className="mt-2 divide-y divide-task-border/70">{shown.map((phone) => <PhoneRow key={phone.id} phone={phone} />)}</ul> : <EmptyState title="No phone uses the app yet" />}
        </>}
      </Card>
    </div>
  );
}

function PhoneRow({ phone }: Readonly<{ phone: DiagnosedPhone }>) {
  const [open, setOpen] = useState(false);
  const { facts } = phone;
  return (
    <li>
      <button aria-expanded={open} className="flex w-full items-start gap-3 rounded-2xl py-3 text-left hover:bg-task-muted" onClick={() => setOpen(!open)} type="button">
        <Smartphone aria-hidden className="mt-0.5 size-5 shrink-0 text-task-text-muted" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-bold leading-5 text-task-text">{phone.person}{phone.department ? <span className="font-normal text-task-text-muted"> · {phone.department}</span> : null}</span>
          <span className="block break-words text-[13px] text-task-text-muted">{[callPhoneModel(facts), facts?.android ? `Android ${facts.android}` : null, phone.seenAt ? `Last seen ${formatDateTime(phone.seenAt)}` : null].filter(Boolean).join(" · ")}</span>
          {open ? null : <Verdicts phone={phone} />}
        </span>
        <ChevronDown aria-hidden className={cn("mt-1 size-4 shrink-0 text-task-text-muted", open && "rotate-180")} />
      </button>
      {open ? <div className="pb-4 sm:pl-8"><Checks checks={[...callPhoneVerdicts(phone), ...callPhoneChecks(phone)]} /></div> : null}
    </li>
  );
}

function Verdicts({ phone }: Readonly<{ phone: DiagnosedPhone }>) {
  return <span className="mt-1.5 flex flex-wrap gap-1.5">{callPhoneVerdicts(phone).map((check) => <Chip className="max-w-full !shrink !whitespace-normal !rounded-xl" icon={STATE[check.state][0]} key={check.key} tone={STATE[check.state][2]}>{check.label}: {check.says}</Chip>)}</span>;
}

function Checks({ checks }: Readonly<{ checks: readonly PhoneCheck[] }>) {
  return (
    <dl className="grid gap-x-8 text-sm lg:grid-cols-2">{checks.map((check) => {
      const [Icon, ink, , name] = STATE[check.state];
      return (
        <div className="flex items-start gap-2.5 border-t border-task-border/70 py-2" key={check.key}>
          <Icon aria-label={name} className={cn("mt-0.5 size-4 shrink-0", ink)} role="img" />
          <dt className="w-32 shrink-0 break-words text-task-text-muted sm:w-44">{check.label}</dt>
          <dd className="min-w-0 flex-1 break-words font-semibold text-task-text">{check.says}{check.at ? <span className="font-normal text-task-text-muted"> · {formatDateTime(check.at)}</span> : null}
            {check.fix && check.state !== "ok" ? <span className="block font-normal text-task-text-muted">{check.fix}</span> : null}</dd>
        </div>
      );
    })}</dl>
  );
}

/** The phone in hand: asked now, not from what was reported before. */
function ThisPhone({ me, onChecked }: Readonly<{ me: string; onChecked: () => void }>) {
  const [phone, setPhone] = useState<DiagnosedPhone | null>(null);
  const [silent, setSilent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"run" | "retry" | null>("run");
  const check = useCallback(async () => {
    let quiet: string | null = null;
    const [told, mine] = await Promise.all([
      readPhoneFacts().catch((caught: unknown) => { quiet = errorMessage(caught); return null; }),
      loadMyCallPhone().then((value) => { setError(null); return value; }, (caught: unknown) => { setError(errorMessage(caught)); return null; }),
    ]);
    setSilent(quiet);
    setPhone(diagnosedFromHere(parseCallPhoneFacts(told?.facts), mine, nativeCallsVersion()));
    // The list below and the administrator's computer show the same.
    await reportThisPhone(me, true);
    onChecked();
  }, [me, onChecked]);
  const act = async (kind: "run" | "retry") => {
    setBusy(kind); setError(null);
    try {
      if (kind === "retry") { await retryCallConnection(me); await new Promise((resolve) => window.setTimeout(resolve, 3_000)); }
      await check();
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); }
  };
  useEffect(() => { void act("run"); }, []);
  const checks = phone ? [...callPhoneVerdicts(phone), ...callPhoneChecks(phone).map((item): PhoneCheck => silent && item.key === "bridge" ? { ...item, state: "bad", says: silent } : item)] : [];
  return (
    <Card title="This phone">
      <div className="mb-3 flex flex-wrap gap-2">
        <Button className="min-h-11 flex-1 sm:flex-none" disabled={!!busy} onClick={() => void act("run")} type="button">{busy === "run" ? "Checking…" : "Run Diagnostics"}</Button>
        <Button className="min-h-11 flex-1 sm:flex-none" disabled={!!busy} onClick={() => void act("retry")} type="button" variant="secondary">{busy === "retry" ? "Connecting…" : "Retry Connection"}</Button>
      </div>
      {error ? <ErrorPanel message={error} /> : null}
      {phone ? <Checks checks={checks} /> : <SkeletonRows label="Checking this phone" rows={5} />}
    </Card>
  );
}
