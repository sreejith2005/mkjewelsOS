import { useState } from "react";
import { CALL_NUMBER_STATES, type CallLogNumber, type CallLogRule } from "@jewelos/core";
import { loadCallLogRule, saveCallLogNumber, saveCallLogRule } from "@jewelos/data/customers/calling";
import { Card, LinkButton } from "@/components/kit";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { useServerRead } from "@/features/crm/CrmShared";

const RULES: readonly Readonly<{ value: CallLogRule; label: string; note: string }>[] = [
  { value: "designation", label: "By designation", note: "Every call on the phones of the designations, departments and people chosen in Permission management." },
  { value: "official_number", label: "By official number", note: "Only calls on a SIM with an official number. Calls on any other SIM stay on the phone." },
];
const PEOPLE = "/settings/permissions?tab=access&key=calls.phone_history";
const NUMBERS = "/users";
const phones = (count: number) => `${count} ${count === 1 ? "phone" : "phones"}`;

/** Calls > Settings (migration 0665): whose phones' calls are taken, by designation or by official number, and each number's switch. Shown to people who manage permissions. */
export function CallLogRuleCard({ navigate }: Readonly<{ navigate: (to: string) => void }>) {
  const read = useServerRead(loadCallLogRule, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const setup = read.data;
  if (read.error && !setup) return <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />;
  if (!setup) return read.loading ? <SkeletonRows label="Loading whose calls are logged" rows={3} /> : null;
  const act = async (work: () => Promise<void>) => {
    setBusy(true); setError(null); setAsking(false);
    try { await work(); read.reload(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  const byNumber = setup.rule === "official_number";
  const choose = (rule: CallLogRule) => {
    if (rule === setup.rule) { setAsking(false); return; }
    if (rule === "official_number" && setup.oldApps) setAsking(true); else void act(() => saveCallLogRule(rule));
  };
  return (
    <Card title="Whose calls are logged"><div data-testid="calls-log-rule">
      <div aria-label="Whose calls are logged" className="grid gap-2 sm:grid-cols-2" role="radiogroup">{RULES.map((rule) => (
        <button aria-checked={rule.value === setup.rule} className={cn("rounded-2xl p-4 text-left ring-1 ring-inset disabled:opacity-60", rule.value === setup.rule ? "bg-tint-gold ring-gold" : "ring-task-border hover:bg-task-muted")} disabled={busy} key={rule.value} onClick={() => choose(rule.value)} role="radio" type="button">
          <span className="block text-[15px] font-bold text-task-text">{rule.label}</span><span className="mt-1 block text-[13px] leading-[1.125rem] text-task-text-label">{rule.note}</span>
        </button>
      ))}</div>
      {asking ? <div className="mt-3 rounded-2xl bg-tint-amber p-4 text-sm text-tint-amber-ink" role="alert">
        <p>{phones(setup.oldApps)} {setup.oldApps === 1 ? "has" : "have"} an old app. Calls from there stop until the app is updated.</p>
        <div className="mt-3 flex flex-wrap gap-2"><Button className="min-h-11" onClick={() => void act(() => saveCallLogRule("official_number"))} type="button">Change now</Button><Button className="min-h-11" onClick={() => setAsking(false)} type="button" variant="secondary">Cancel</Button></div>
      </div> : null}
      {error ? <p className="mt-2 text-sm text-danger" role="alert">{error}</p> : null}
      {byNumber ? <>
        {setup.oldApps ? <p className="mt-3 text-sm text-danger">{phones(setup.oldApps)} with an official number {setup.oldApps === 1 ? "has" : "have"} an old app and {setup.oldApps === 1 ? "sends" : "send"} no calls.</p> : null}
        {setup.unmatched ? <p className="mt-3 text-sm text-danger">{phones(setup.unmatched)} did not say which SIM some calls were on. Those calls are not logged.</p> : null}
        <div className="mt-4 flex items-center justify-between gap-3"><h3 className="text-[15px] font-bold text-task-text">Official numbers</h3><LinkButton onClick={() => navigate(NUMBERS)}>Add in Users</LinkButton></div>
        {setup.numbers.length ? <ul aria-label="Official numbers" className="divide-y divide-task-border">{setup.numbers.map((number) => <NumberRow busy={busy} key={number.phone} number={number} onAskAgain={() => void act(() => saveCallLogNumber(number.phone, { askAgain: true }))} onChange={(on) => void act(() => saveCallLogNumber(number.phone, { on }))} />)}</ul>
          : <p className="py-3 text-sm text-task-text-muted">No official numbers yet.</p>}
      </> : <LinkButton className="mt-3" onClick={() => navigate(PEOPLE)}>Choose designations and people</LinkButton>}
    </div></Card>
  );
}

function NumberRow({ busy, number, onAskAgain, onChange }: Readonly<{ busy: boolean; number: CallLogNumber; onAskAgain: () => void; onChange: (on: boolean) => void }>) {
  const shown = number.phone.replace(/^91(?=\d{10}$)/, "");
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-bold text-task-text">{shown}<span className="font-normal text-task-text-muted"> · {number.owner}</span></span>
        {number.users.length ? number.users.map((user) => <span className={cn("block break-words text-[13px]", user.state === "personal" || user.state === "no_access" ? "text-danger" : "text-task-text-muted")} key={user.name}>{user.name}: {CALL_NUMBER_STATES[user.state]}</span>)
          : <span className="block text-[13px] text-danger">Nobody uses it. Choose “Used now by” in Users.</span>}
        {number.on && number.users.some((user) => user.state === "chosen") ? <LinkButton className="mt-1" disabled={busy} onClick={onAskAgain}>Ask for the SIM again</LinkButton> : null}
      </span>
      <button aria-checked={number.on} aria-label={`Calls and recordings of ${shown}`} className="grid h-11 w-14 shrink-0 place-items-center rounded-full disabled:opacity-60" disabled={busy} onClick={() => onChange(!number.on)} role="switch" type="button">
        <span className={cn("relative h-7 w-12 rounded-full transition motion-reduce:transition-none", number.on ? "bg-success" : "bg-task-text-muted/40")}><span className={cn("absolute top-1 size-5 rounded-full bg-task-bg transition-[left] motion-reduce:transition-none", number.on ? "left-6" : "left-1")} /></span>
      </button>
    </li>
  );
}
