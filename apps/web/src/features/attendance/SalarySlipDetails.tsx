import { useState } from "react";
import type { SalaryLetterhead, SalarySettings } from "@jewelos/core/attendance";
import { loadSalarySettings, saveSalarySettings } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Button, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { LetterheadLogo } from "./LetterheadLogo";
import { useAttendanceLoad } from "./parts";

const LINES: readonly Readonly<[keyof SalaryLetterhead, string]>[] = [["company", "Company name"], ["cin", "CIN"], ["address", "Address"], ["phone", "Phone"], ["email", "Email"], ["website", "Website"], ["instagram", "Instagram"], ["facebook", "Facebook"], ["approved_by", "Approved by (on every slip)"]];

/** The chosen logo as a PNG no wider than it is printed. */
async function logoFile(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url;
    await image.decode().catch(() => { throw new Error("This picture cannot be read. Choose a PNG or JPG."); });
    const scale = Math.min(1, 600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas"); canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length < 250_000) return png;
    const pen = canvas.getContext("2d"); if (pen) { pen.globalCompositeOperation = "destination-over"; pen.fillStyle = "white"; pen.fillRect(0, 0, canvas.width, canvas.height); }
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally { URL.revokeObjectURL(url); }
}

export function SalarySlipDetails() {
  const state = useAttendanceLoad(() => loadSalarySettings(), "slip-details");
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  return <Details start={state.data} />;
}

function Details({ start }: Readonly<{ start: SalarySettings }>) {
  const [value, setValue] = useState(start);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const line = (key: keyof SalaryLetterhead, text: string) => setValue((current) => ({ ...current, letterhead: { ...current.letterhead, [key]: text } }));
  const save = () => { setBusy(true); setFailure(null); saveSalarySettings(value).then(() => toast.success("Saved")).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false)); };
  return <SectionCard title="Slip details">
    <div className="space-y-5">
      <section className="space-y-3"><h3 className="text-sm font-semibold text-task-text">Counting</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="label">Leave days credited every month</span><input className="field" max={10} min={0} onChange={(event) => setValue({ ...value, leave_credit: Number(event.target.value) })} step="0.5" type="number" value={value.leave_credit} /></label>
          <label className="block"><span className="label">Late days that cost a cut (0: never)</span><input className="field" max={31} min={0} onChange={(event) => setValue({ ...value, late_count: Math.round(Number(event.target.value)) })} type="number" value={value.late_count} /></label>
          {value.late_count ? <label className="block"><span className="label">Days cut each time</span><input className="field" max={5} min={0} onChange={(event) => setValue({ ...value, late_days: Number(event.target.value) })} step="0.25" type="number" value={value.late_days} /></label> : null}
        </div>
        {value.leave_credit ? <label className="flex min-h-11 items-center gap-3 text-sm"><input checked={value.leave_credit_part_b} className="size-4 accent-gold" onChange={(event) => setValue({ ...value, leave_credit_part_b: event.target.checked })} type="checkbox" />Credit the leave day at the Part B rate only, for people who have a Part B</label> : null}
      </section>
      <section className="space-y-3"><h3 className="text-sm font-semibold text-task-text">Letterhead</h3>
        <div className="flex flex-wrap items-center gap-4"><span className="salary-sheet !m-0 !w-auto rounded-xl border border-task-border !p-3">{value.letterhead.logo ? <img alt="Logo on the slip" className="sheet-logo" src={value.letterhead.logo} /> : <LetterheadLogo className="sheet-logo" />}</span>
          <div className="space-y-2"><label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-task-border px-4 text-sm font-semibold hover:border-gold/50">Change logo<input accept="image/png,image/jpeg" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) logoFile(file).then((logo) => line("logo", logo)).catch((cause: unknown) => setFailure(errorMessage(cause))); event.target.value = ""; }} type="file" /></label>{value.letterhead.logo ? <Button onClick={() => line("logo", "")} variant="ghost">Use the drawn logo</Button> : null}</div></div>
        <div className="grid gap-3 sm:grid-cols-2">{LINES.map(([key, label]) => <label className="block" key={key}><span className="label">{label}</span><input className="field" maxLength={200} onChange={(event) => line(key, event.target.value)} value={value.letterhead[key] ?? ""} /></label>)}</div>
      </section>
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      <div className="flex justify-end"><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save slip details"}</Button></div>
    </div>
  </SectionCard>;
}
