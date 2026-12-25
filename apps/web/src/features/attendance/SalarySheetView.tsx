import type { ReactNode } from "react";
import { rupeesInWords, type SalaryLetterhead, type SalaryPair, type SalarySheet } from "@jewelos/core/attendance";
import { cn } from "@/lib/utils";
import { LetterheadLogo } from "./LetterheadLogo";
import { monthLabel } from "./parts";

const money = (value: number) => `${value < 0 ? "−" : ""}₹${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const units = (value: number) => value.toFixed(2);
const date = (iso: string) => new Date(iso.length > 10 ? iso : `${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: iso.length > 10 ? "Asia/Kolkata" : "UTC" });

function Row({ label, values, strong }: Readonly<{ label: ReactNode; values: readonly ReactNode[]; strong?: boolean }>) {
  return <tr className={cn(strong && "sheet-strong")}><th scope="row">{label}</th>{values.map((value, index) => <td key={index}>{value}</td>)}</tr>;
}
const pair = (value: SalaryPair, sign = 1) => [money(sign * value[0]), money(sign * value[1]), money(sign * (value[0] + value[1]))];
function Table({ title, head, children }: Readonly<{ title?: string; head: readonly string[]; children: ReactNode }>) {
  return <table>{title ? <caption>{title}</caption> : null}<colgroup><col className="w-[46%]" /><col /><col /><col /></colgroup><thead><tr>{head.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{children}</tbody></table>;
}

/** The company's Employee Salary & Attendance Sheet on its letterhead: one A4 page, the same on screen and on paper. */
export function SalarySheetView({ sheet, letterhead }: Readonly<{ sheet: SalarySheet; letterhead: SalaryLetterhead }>) {
  const hours = sheet.unit === "hours";
  const unit = hours ? "Hours" : "Days";
  const one = hours ? "Hour" : "Day";
  const month = monthLabel(sheet.month);
  const d = sheet.deductions; const a = sheet.additions;
  const total: SalaryPair = [d.total, 0];
  const contact = [letterhead.facebook && `f  ${letterhead.facebook}`, letterhead.phone, letterhead.email, letterhead.website, letterhead.instagram].filter(Boolean);
  return <article className="salary-sheet" aria-label={`Salary slip of ${sheet.name}, ${month}`}>
    <header>
      <div><p>Date: {date(sheet.published_at ?? new Date().toISOString())}</p>{sheet.published || sheet.published_at ? null : <p data-screen="">Not published yet</p>}</div>
      {letterhead.logo ? <img alt="MK Jewels" className="sheet-logo" src={letterhead.logo} /> : <LetterheadLogo className="sheet-logo" />}
    </header>
    <h2>Employee Salary &amp; Attendance Sheet</h2>
    <table className="sheet-who"><tbody>
      <tr><th scope="row">Employee name</th><td>{sheet.name}{sheet.code ? ` (${sheet.code})` : ""}</td><th scope="row">Month / year</th><td>{month}</td></tr>
      <tr><th scope="row">Designation</th><td>{sheet.designation ?? "—"}</td><th scope="row">Department</th><td>{sheet.department ?? "—"}</td></tr>
      {sheet.joined_on ? <tr><th scope="row">Date of joining</th><td>{date(sheet.joined_on)}</td><th scope="row">Monthly gross</th><td>{money(sheet.gross)}</td></tr> : null}
    </tbody></table>
    <table className="sheet-days"><caption>Step 1 — Attendance summary</caption>
      <thead><tr><th scope="col">Description</th><th scope="col">{unit}</th><th scope="col">Description</th><th scope="col">{unit}</th></tr></thead>
      <tbody>
        <tr><th scope="row">Total working {unit.toLowerCase()} in {month}</th><td>{units(sheet.units.total)}</td><th scope="row">{unit} present (with week offs and holidays)</th><td>{units(sheet.units.present)}</td></tr>
        <tr><th scope="row">Late / early going deduction (in {unit.toLowerCase()})</th><td>{units(sheet.units.late)}</td><th scope="row">Absent {unit.toLowerCase()}</th><td>{units(sheet.units.absent)}</td></tr>
        <tr className="sheet-strong"><th scope="row">Effective {unit.toLowerCase()} for salary = present − late deduction</th><td>{units(sheet.units.effective)}</td><th scope="row">Paid leave credited separately in Step 3</th><td>{units(sheet.units.credit)}</td></tr>
      </tbody></table>
    <p className="sheet-note">Rate per {one.toLowerCase()} = monthly salary ÷ {units(sheet.divisor).replace(/\.00$/, "")}{hours ? ` hours (${sheet.divisor / sheet.full_day_hours} days of ${sheet.full_day_hours} hours)` : " days"}. {sheet.notes.join(" ")}</p>
    <Table head={["Description", "Part A – cheque", "Part B", "Total (₹)"]} title={`Step 2 — Salary structure & per ${one.toLowerCase()} rate (monthly gross = ${money(sheet.gross)})`}>
      <Row label="Monthly salary" values={pair(sheet.salary)} />
      <Row label={`÷ ${unit} in month (for the per ${one.toLowerCase()} calculation)`} values={[0, 1, 2].map(() => units(sheet.divisor).replace(/\.00$/, ""))} />
      <Row label={`Per ${one.toLowerCase()} rate (used in Step 4)`} strong values={sheet.rate.map(money)} />
    </Table>
    <Table head={["Deductions (Part A only)", "Part A (₹)", "Part B (₹)", "Total (₹)"]}>
      <Row label="Professional Tax (PT)" values={pair([d.pt, 0])} />
      <Row label={`PF${d.pf_percent ? ` (${d.pf_percent}% of basic)` : ""}`} values={pair([d.pf, 0])} />
      <Row label={`ESIC – employee share${d.esic_percent ? ` (${d.esic_percent}%)` : ""}`} values={pair([d.esic, 0])} />
      <Row label="Other deductions" values={pair([d.other, 0])} />
      <Row label="Total deductions" strong values={pair(total)} />
    </Table>
    <Table head={["Description", "Part A (₹)", "Part B (₹)", "Total (₹)"]} title="Step 3 — Additions (arrears / OT / allowances / paid leave credit)">
      <Row label="Previous month salary arrears, if any" values={pair(a.arrears)} />
      <Row label="Approved voucher / expense" values={pair(a.voucher)} />
      <Row label="Approved OT" values={pair(a.ot)} />
      <Row label="(+) Paid leave credited this month" values={pair(a.leave)} />
      <Row label="Total additions" strong values={pair(a.total)} />
    </Table>
    <Table head={["Description", "Part A – cheque (₹)", "Part B (₹)", "Total (₹)"]} title="Step 4 — Final payment summary">
      <Row label={`Per ${one.toLowerCase()} rate (from Step 2)`} values={sheet.rate.map(money)} />
      <Row label={`× Effective ${unit.toLowerCase()} (from Step 1)`} values={[0, 1, 2].map(() => units(sheet.units.effective))} />
      <Row label={`Salary earned (per ${one.toLowerCase()} × effective ${unit.toLowerCase()})`} strong values={sheet.earned.map(money)} />
      <Row label="(–) Total deductions (Part A only)" values={pair(total, -1)} />
      <Row label="(+) Total additions (from Step 3)" values={pair(a.total)} />
      <Row label="Last month balance (carry forward)" values={pair(sheet.balance)} />
      <Row label="Total payable this month" strong values={[money(sheet.payable[0]), money(sheet.payable[1]), money(sheet.net)]} />
    </Table>
    <p className="sheet-note"><b>Rupees:</b> {rupeesInWords(sheet.net)}{sheet.note ? <><br />{sheet.note}</> : null}</p>
    <table className="sheet-sign"><tbody>
      <tr><th scope="col">Prepared by (HR)</th><th scope="col">Approved by</th><th scope="col">Receiver&apos;s signature</th></tr>
      <tr><td>{sheet.prepared_by ?? ""}</td><td>{sheet.approved_by ?? letterhead.approved_by ?? ""}</td><td>{sheet.name}</td></tr>
    </tbody></table>
    <p className="sheet-note">Note: This is a system generated document and does not require a signature.</p>
    {letterhead.company ? <footer><b>{letterhead.company}</b>{letterhead.cin ? <span>CIN : {letterhead.cin}</span> : null}<hr />{letterhead.address ? <span>{letterhead.address}</span> : null}{contact.length ? <span>{contact.join("   |   ")}</span> : null}</footer> : null}
  </article>;
}

/** Paper rules of the slip: its own margins, colours kept, one page each. */
export const SHEET_PRINT = "@page{size:A4;margin:9mm 11mm}.salary-sheet{padding:0!important;max-width:none!important;font-size:8pt!important;line-height:1.25!important;break-after:page}.salary-sheet:last-child{break-after:auto}.salary-sheet table{font-size:8pt!important;margin-top:4px!important}.salary-sheet .sheet-logo{height:70px!important}.salary-sheet th,.salary-sheet td{padding:1.7px 6px!important}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}";
