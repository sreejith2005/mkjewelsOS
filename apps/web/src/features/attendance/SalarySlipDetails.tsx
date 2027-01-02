import { useState } from "react";
import type { SalaryLetterhead, SalarySettings } from "@jewelos/core/attendance";
import { loadSalarySettings, saveSalarySettings } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Button, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { ByFranchise } from "@/components/ByFranchise";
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
  return <ByFranchise section="attendance.salary">{(franchise) => <SlipDetails franchise={franchise?.id ?? null} />}</ByFranchise>;
}

function SlipDetails({ franchise }: Readonly<{ franchise: string | null }>) {
  const state = useAttendanceLoad(() => loadSalarySettings(franchise), franchise ?? "slip-details");
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  return <Details franchise={franchise} start={state.data} />;
}

function Details({ start, franchise }: Readonly<{ start: SalarySettings; franchise: string | null }>) {
  const [value, setValue] = useState(start);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const line = (key: keyof SalaryLetterhead, text: string) => setValue((current) => ({ ...current, letterhead: { ...current.letterhead, [key]: text } }));
  const number = (key: "basic_percent" | "hra_percent" | "leave_credit" | "late_count" | "late_days", label: string, max: number, step = 1) => <label className="block"><span className="label">{label}</span><input className="field" max={max} min={0} onChange={(event) => setValue({ ...value, [key]: key === "late_count" ? Math.round(Number(event.target.value)) : Number(event.target.value) })} step={step} type="number" value={value[key]} /></label>;
  const save = () => { setBusy(true); setFailure(null); saveSalarySettings(value, franchise).then(() => toast.success("Saved")).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false)); };
  return <SectionCard title="Slip details">
    <div className="space-y-5">
      <section className="space-y-3"><h3 className="text-sm font-semibold text-task-text">Salary</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {number("basic_percent", "Basic (% of salary)", 100)}{number("hra_percent", "HRA (% of Basic)", 100)}
          {number("leave_credit", "Extra paid days every month", 10, 0.5)}
          {number("late_count", "Late days that cost a cut (0: never)", 31)}{value.late_count ? number("late_days", "Days cut each time", 5, 0.25) : null}
        </div>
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
