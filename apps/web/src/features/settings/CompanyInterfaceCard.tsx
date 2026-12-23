import { useState } from "react";
import { Eye, EyeOff, LayoutTemplate, RotateCcw } from "@/components/icons";
import { COMPANY_INTERFACE_LABELS, companyInterfaceConfirmation, type CompanyInterface } from "@jewelos/core";
import { CompanyInterfaceConflictError } from "@jewelos/data/settings/companyInterfacePublish";
import { Button, Modal, Notice } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { useInterface } from "@/theme/InterfaceContext";
import { cn } from "@/lib/utils";

const OPTIONS: ReadonlyArray<Readonly<{ value: CompanyInterface; hint: string }>> = [
  { value: "classic", hint: "The current look: cards, gold and the full dashboard." },
  { value: "focus", hint: "Today's work first, larger text and buttons, fewer boxes." },
];

/**
 * Settings > Company interface. Only the actual Super Admin sees it (and the
 * database refuses everyone else). The live status changes only after the
 * server confirms the write.
 */
export function CompanyInterfaceCard({ companyName }: { companyName: string }) {
  const ui = useInterface();
  const live = ui.setting?.interface ?? "classic";
  const [choice, setChoice] = useState<CompanyInterface | null>(null);
  const selected = choice ?? (ui.previewing ? ui.applied : live);
  const [confirm, setConfirm] = useState<{ next: CompanyInterface; requestKey: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  if (!ui.canManage) return null;

  const notInstalled = ui.readState === "unavailable";
  const unreadable = ui.readState === "retrying" && !ui.setting;
  const openConfirm = (next: CompanyInterface) => {
    setMessage(null);
    // One key per confirmation: a double tap or a retry replays the same write.
    setConfirm({ next, requestKey: crypto.randomUUID() });
  };
  const apply = async () => {
    if (!confirm || saving) return;
    setSaving(true);
    try {
      const confirmed = await ui.publish(confirm.next, confirm.requestKey);
      setChoice(null);
      setConfirm(null);
      setMessage({ tone: "success", text: `Everyone now sees ${COMPANY_INTERFACE_LABELS[confirmed.interface]}.` });
    } catch (error) {
      setConfirm(null);
      if (error instanceof CompanyInterfaceConflictError) {
        await ui.refresh();
        setChoice(null);
      }
      setMessage({ tone: "danger", text: error instanceof Error ? error.message : "The company interface could not be saved." });
    } finally {
      setSaving(false);
    }
  };

  return <Panel id="settings-company-interface" title="Company interface">
    <div className="flex flex-col gap-4">
      <p className="text-sm" aria-live="polite">
        <span className="text-task-text-muted">Live for everyone: </span>
        <strong>{unreadable ? "Checking…" : COMPANY_INTERFACE_LABELS[live]}</strong>
        {ui.previewing ? <span className="ml-2 inline-flex items-center gap-1 rounded-md border border-gold/40 px-2 py-0.5 text-xs font-semibold text-gold-secondary"><Eye aria-hidden className="size-3.5" />Previewing {COMPANY_INTERFACE_LABELS[ui.applied]} on this device</span> : null}
      </p>
      {notInstalled ? <Notice tone="task">This setting is not on the server yet. Everyone stays on Classic until it is installed.</Notice> : null}
      {ui.recovered ? <Notice tone="danger">Focus could not load on this device, so it is showing Classic.</Notice> : null}

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Interface</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {OPTIONS.map((option) => <label className={cn("flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3", selected === option.value ? "border-gold bg-gold/5" : "border-task-border")} key={option.value}>
            <input checked={selected === option.value} className="mt-1" name="company-interface" onChange={() => setChoice(option.value)} type="radio" value={option.value} />
            <span className="min-w-0"><span className="block text-sm font-semibold">{COMPANY_INTERFACE_LABELS[option.value]}{option.value === live ? <span className="ml-1.5 font-normal text-task-text-muted">(live)</span> : null}</span><span className="mt-0.5 block text-sm text-task-text-muted">{option.hint}</span></span>
          </label>)}
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {ui.previewing
          ? <Button onClick={() => { ui.exitPreview(); setChoice(null); }} variant="secondary"><EyeOff />Exit preview</Button>
          : selected !== ui.applied ? <Button onClick={() => void ui.startPreview(selected)} variant="secondary"><Eye />Preview on this device</Button> : null}
        {selected !== live ? <Button disabled={saving || notInstalled || unreadable} onClick={() => openConfirm(selected)}><LayoutTemplate />Apply to everyone</Button> : null}
        {live === "focus" && selected === live ? <Button disabled={saving || notInstalled} onClick={() => openConfirm("classic")} variant="secondary"><RotateCcw />Switch back to Classic</Button> : null}
      </div>
      {message ? <div role={message.tone === "danger" ? "alert" : "status"}><Notice tone={message.tone}>{message.text}</Notice></div> : null}
    </div>

    {confirm ? <Modal onClose={() => { if (!saving) setConfirm(null); }} title={`Switch to ${COMPANY_INTERFACE_LABELS[confirm.next]}?`}>
      <p className="text-base text-task-text">{companyInterfaceConfirmation(companyName, confirm.next)}</p>
      <p className="mt-2 text-sm text-task-text-muted">Phones and computers change within a few seconds. You can switch back at any time.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button disabled={saving} onClick={() => setConfirm(null)} variant="secondary">Cancel</Button>
        <Button aria-busy={saving} disabled={saving} onClick={() => void apply()}>{saving ? "Applying…" : "Apply to everyone"}</Button>
      </div>
    </Modal> : null}
  </Panel>;
}
