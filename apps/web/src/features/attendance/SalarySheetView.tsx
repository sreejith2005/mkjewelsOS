import { Fragment, type ReactNode } from "react";
import { rupeesInWords, type SalaryLetterhead, type SalarySlip } from "@jewelos/core/attendance";
import { Camera, Mail, MapPin, Monitor, Phone } from "@/components/icons";
import { LetterheadLogo } from "./LetterheadLogo";
import { monthLabel } from "./parts";

export type SlipFormat = "slip" | "detailed";
export const SLIP_FORMATS: readonly Readonly<{ id: SlipFormat; label: string }>[] = [{ id: "slip", label: "Salary slip" }, { id: "detailed", label: "Detailed slip" }];

const money = (value: number) => `${value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rs = (value: number) => `${value < 0 ? "−" : ""}₹${money(Math.abs(value))}`;
/** 27, 27.5: no needless zeros. */
const units = (value: number) => String(Math.round(value * 100) / 100);
const date = (iso: string) => new Date(iso.length > 10 ? iso : `${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: iso.length > 10 ? "Asia/Kolkata" : "UTC" });

/** The salary slip on the company's letterhead, one A4 page: as companies give it, or worked out line by line. */
export function SalarySheetView({ sheet, letterhead, format = "slip" }: Readonly<{ sheet: SalarySlip; letterhead: SalaryLetterhead; format?: SlipFormat }>) {
  const contact = ([[null, letterhead.facebook], [Phone, letterhead.phone], [Mail, letterhead.email], [Monitor, letterhead.website], [Camera, letterhead.instagram]] as const).filter(([, text]) => text);
  return <article className={["salary-sheet", format === "slip" ? "" : "sheet-detailed", isLong(sheet) ? "sheet-long" : ""].filter(Boolean).join(" ")} aria-label={`${format === "slip" ? "Salary slip" : "Detailed salary slip"} of ${sheet.name}, ${monthLabel(sheet.month)}`}>
    <header>{letterhead.logo ? <img alt="MK Jewels" className="sheet-logo" src={letterhead.logo} /> : <LetterheadLogo className="sheet-logo" />}<p><b>Date:</b> {date(sheet.published_at ?? new Date().toISOString())}</p></header>
    {format === "slip" ? <Official letterhead={letterhead} sheet={sheet} /> : <Detailed letterhead={letterhead} sheet={sheet} />}
    <p className="sheet-note">Note: This is a system generated document and does not require a signature.</p>
    {letterhead.company ? <footer><b>{letterhead.company}</b>{letterhead.cin ? <span>CIN : {letterhead.cin}</span> : null}<hr />
      {letterhead.address ? <span className="sheet-line"><MapPin aria-hidden />{letterhead.address}</span> : null}
      {contact.length ? <span className="sheet-line">{contact.map(([Icon, text]) => <span key={text}>{Icon ? <Icon aria-hidden /> : <i aria-hidden>f</i>}{text}</span>)}</span> : null}</footer> : null}
  </article>;
}

type Page = Readonly<{ sheet: SalarySlip; letterhead: SalaryLetterhead }>;
/** Paid besides the salary; a line only when there is something in it. */
const extras = (sheet: SalarySlip) => ([["Overtime", sheet.earnings.ot], ["Paid leave", sheet.earnings.leave], ["Arrears of the previous month", sheet.earnings.arrears], ["Voucher / expense", sheet.earnings.voucher]] as const).filter(([, amount]) => amount !== 0);
/** More lines than usual, such as arrears with a long note: printed a little smaller, to stay on one page. */
const isLong = (sheet: SalarySlip) => extras(sheet).length + (sheet.deductions.esic ? 1 : 0) + (sheet.balance ? 1 : 0) + Math.ceil([sheet.note, ...sheet.notes].join(" ").trim().length / 80) > 4;

function Official({ sheet, letterhead }: Page) {
  const month = monthLabel(sheet.month); const d = sheet.deductions; const unit = sheet.unit === "hours" ? "hours" : "days";
  const part = (label: string, amount: number) => <tr key={label}><th colSpan={2} scope="row">{label}</th><td>{money(amount)}</td><td /></tr>;
  const less = (label: string, amount: number) => <tr key={label}><th scope="row">Less:</th><th scope="row">{label}</th><td /><td>{money(amount)}</td></tr>;
  return <>
    <div className="sheet-letter"><p><b>To,</b></p><p>{sheet.name}</p><p><b>Subject:</b> Salary slip for the month of {month}, Gross salary {rs(sheet.gross)}{sheet.joined_on ? `, Date of joining: ${date(sheet.joined_on)}` : ""}.</p></div>
    <table className="sheet-slip">
      <colgroup><col className="w-[25%]" /><col className="w-[31%]" /><col className="w-[22%]" /><col className="w-[22%]" /></colgroup>
      <thead>
        {letterhead.company ? <tr><th className="sheet-company" colSpan={4}>{letterhead.company}</th></tr> : null}
        {letterhead.address ? <tr><td className="sheet-center" colSpan={4}>{letterhead.address}</td></tr> : null}
        <tr className="sheet-strong"><th className="sheet-center" colSpan={4}>Salary slip for the month of {month}</th></tr>
      </thead>
      <tbody>
        <tr><th scope="row">Employee name</th><td className="sheet-text">{sheet.name}</td><th scope="row">Employee code</th><td className="sheet-text">{sheet.code ?? "—"}</td></tr>
        <tr><th scope="row">Designation</th><td className="sheet-text">{sheet.designation ?? "—"}</td><th scope="row">Department</th><td className="sheet-text">{sheet.department ?? "—"}</td></tr>
        <tr><th scope="row">Total working {unit}</th><td className="sheet-text">{units(sheet.units.total)}</td><th scope="row">Actual working {unit}</th><td className="sheet-text">{units(sheet.units.effective)}</td></tr>
        <tr className="sheet-strong"><th colSpan={2} scope="col">Particulars</th><th className="sheet-right" scope="col">Rs.</th><th className="sheet-right" scope="col">Rs.</th></tr>
        {part("Basic", sheet.earnings.basic)}{part("HRA", sheet.earnings.hra)}{part("Other allowances", sheet.earnings.other)}{part("Incentive", sheet.earnings.incentive)}
        {extras(sheet).map(([label, amount]) => part(label, amount))}
        <tr className="sheet-strong"><th colSpan={3} scope="row">Salary for the month of {month}</th><td>{money(sheet.earnings.total)}</td></tr>
        {less("Other deductions", d.other)}{less("PF deduction", d.pf)}{less("PT", d.pt)}{d.esic ? less("ESIC", d.esic) : null}
        {sheet.balance ? <tr><th colSpan={3} scope="row">Last month balance</th><td>{money(sheet.balance)}</td></tr> : null}
        <tr className="sheet-total"><th colSpan={3} scope="row">Net salary payable</th><td>{money(sheet.net)}</td></tr>
        <tr><th scope="row">Rupees</th><td className="sheet-text" colSpan={3}>{rupeesInWords(sheet.net)}</td></tr>
        {sheet.note ? <tr><th scope="row">Note</th><td className="sheet-text" colSpan={3}>{sheet.note}</td></tr> : null}
      </tbody>
    </table>
    <Signatures letterhead={letterhead} sheet={sheet} />
    {letterhead.company ? <div className="sheet-letter"><p>Warm regards,</p><p className="sheet-signatory"><b>Authorised Signatory</b><br /><b>{letterhead.company}</b></p></div> : null}
  </>;
}

function Signatures({ sheet, letterhead }: Page) {
  return <table className="sheet-sign"><thead><tr><th scope="col">Prepared by (HR)</th><th scope="col">Approved by</th><th scope="col">Receiver&apos;s signature</th></tr></thead>
    <tbody><tr><td>{sheet.prepared_by ?? ""}</td><td>{sheet.approved_by ?? letterhead.approved_by ?? ""}</td><td>{sheet.name}</td></tr></tbody></table>;
}

type Line = Readonly<[label: string, how: ReactNode, amount: string]>;
function Step({ title, lines, last }: Readonly<{ title: string; lines: readonly (Line | null)[]; last: readonly [label: string, how: ReactNode, amount: string] }>) {
  return <table className="sheet-step"><caption>{title}</caption><colgroup><col className="w-[34%]" /><col /><col className="w-[20%]" /></colgroup><tbody>
    {lines.map((line) => line ? <Fragment key={line[0]}><tr><th scope="row">{line[0]}</th><td className="sheet-text">{line[1]}</td><td>{line[2]}</td></tr></Fragment> : null)}
    <tr className="sheet-strong"><th scope="row">{last[0]}</th><td className="sheet-text">{last[1]}</td><td>{last[2]}</td></tr>
  </tbody></table>;
}

function Detailed({ sheet, letterhead }: Page) {
  const month = monthLabel(sheet.month); const hours = sheet.unit === "hours"; const unit = hours ? "hours" : "days"; const one = hours ? "hour" : "day";
  const e = sheet.earnings; const d = sheet.deductions; const u = sheet.units; const c = sheet.counts;
  const count = (key: string) => c[key] ?? 0;
  const about = [count("off") ? `${count("off")} week offs and holidays` : "", count("leave") ? `${count("leave")} on leave` : "", count("late") ? `${count("late")} late` : ""].filter(Boolean).join(", ");
  const capped = d.pf_base > 0 && d.pf_base < e.basic;
  return <>
    <h2>Salary slip in detail, {month}</h2>
    <table className="sheet-who"><tbody>
      <tr><th scope="row">Employee name</th><td>{sheet.name}{sheet.code ? ` (${sheet.code})` : ""}</td><th scope="row">Monthly gross</th><td>{rs(sheet.gross)}</td></tr>
      <tr><th scope="row">Designation</th><td>{sheet.designation ?? "—"}</td><th scope="row">Department</th><td>{sheet.department ?? "—"}</td></tr>
      {sheet.joined_on ? <tr><th scope="row">Date of joining</th><td>{date(sheet.joined_on)}</td><th scope="row">Paid by</th><td>{hours ? "Hours" : "Days"}</td></tr> : null}
    </tbody></table>
    <Step last={[`Paid ${unit}`, u.late ? `${units(u.present)} − ${units(u.late)}` : "", units(u.effective)]} lines={[
      [`Total ${unit} in the month`, hours ? `${units(u.total / sheet.full_day_hours)} days of ${units(sheet.full_day_hours)} hours` : "", units(u.total)],
      [`${hours ? "Hours" : "Days"} counted as present`, about ? `With ${about}` : "", units(u.present)],
      [`${hours ? "Hours" : "Days"} not paid`, [count("absent") ? `${count("absent")} absent` : "", count("no_data") ? `${count("no_data")} without attendance records` : ""].filter(Boolean).join(", "), units(u.absent)],
      u.late ? ["Cut for coming late", `${count("late")} late days`, `−${units(u.late)}`] : null]} title="1. Your attendance" />
    <Step last={["Salary earned", `${rs(sheet.gross)} ÷ ${units(sheet.divisor)} × ${units(u.effective)}, in whole rupees`, rs(sheet.earned)]} lines={[
      ["Monthly gross", "", rs(sheet.gross)], [`Salary for one ${one}`, `${rs(sheet.gross)} ÷ ${units(sheet.divisor)} ${unit}`, rs(sheet.rate)]]} title="2. How it is worked out" />
    <Step last={["Total earnings", "", rs(e.total)]} lines={[
      ["Basic", `${units(sheet.basic_percent)}% of the salary earned`, rs(e.basic)], ["HRA", `${units(sheet.hra_percent)}% of Basic`, rs(e.hra)], ["Other allowances", "The rest of the salary earned", rs(e.other)],
      e.incentive ? ["Incentive", "", rs(e.incentive)] : null, ...extras(sheet).map(([label, amount]): Line => [label, label === "Paid leave" ? `${units(u.credit)} ${u.credit === 1 ? one : unit} added` : "", rs(amount)])]} title="3. What you earned" />
    <Step last={["Total deductions", "", rs(d.total)]} lines={[
      ["PF (Provident Fund)", d.pf ? `${units(d.pf_percent)}% of ${capped ? `${rs(d.pf_base)}, the most PF is counted on` : "Basic"}` : "Not cut", rs(d.pf)],
      ["PT (Professional Tax)", d.pt ? "Fixed amount for the month" : "Not cut", rs(d.pt)],
      d.esic ? ["ESIC", `${units(d.esic_percent)}% of the salary earned`, rs(d.esic)] : null, d.other ? ["Other deductions", "", rs(d.other)] : null]} title="4. What was cut" />
    <Step last={["You receive", rupeesInWords(sheet.net), rs(sheet.net)]} lines={[["Total earnings", "From 3", rs(e.total)], ["Total deductions", "From 4", rs(-d.total)], sheet.balance ? ["Last month balance", "", rs(sheet.balance)] : null]} title="5. What you receive" />
    {sheet.note || sheet.notes.length ? <p className="sheet-note">{[sheet.note, ...sheet.notes].filter(Boolean).join(" · ")}</p> : null}
    <Signatures letterhead={letterhead} sheet={sheet} />
  </>;
}

/**
 * Paper rules of the slip: its own margins, colours kept, one page each. An iPhone (and Safari) prints on less paper than the
 * margins say, about 560 by 820 px, and enlarges the text, so there the slip is set closer and takes only the height it needs.
 * Everywhere else it fills the page, with the letterhead's footer at the bottom.
 */
export const SHEET_PRINT_CLOSE = ".salary-sheet,.salary-sheet table{font-size:8.2pt!important;line-height:1.25!important}.salary-sheet table{margin-top:5px!important}.salary-sheet th,.salary-sheet td{padding:1.2px 6px!important}.salary-sheet .sheet-logo{height:72px!important}.salary-sheet .sheet-letter{gap:2px!important;margin-top:5px!important}.salary-sheet .sheet-signatory{margin-top:8px!important}.salary-sheet .sheet-sign td{height:22px!important}.salary-sheet .sheet-note{margin-top:4px!important}.salary-sheet footer{padding-top:2mm!important}.sheet-detailed .sheet-logo{height:56px!important}.sheet-detailed,.sheet-detailed table{font-size:7.4pt!important;line-height:1.2!important}.sheet-detailed table{margin-top:3px!important}.sheet-detailed th,.sheet-detailed td{padding:.8px 6px!important}.sheet-detailed h2{margin:0!important}.sheet-detailed caption{padding:0!important}.sheet-long,.sheet-long table{font-size:7.2pt!important;line-height:1.2!important}.sheet-long th,.sheet-long td{padding:.6px 6px!important}.sheet-long .sheet-logo{height:56px!important}";
export const SHEET_PRINT = "@page{size:A4;margin:10mm 13mm}.salary-sheet{display:flex;flex-direction:column;min-height:268mm;padding:0!important;max-width:none!important;font-size:9.5pt!important;break-after:page}.salary-sheet:last-child{break-after:auto}.salary-sheet table{font-size:9.5pt!important}.salary-sheet footer{margin-top:auto!important;padding-top:4mm}.salary-sheet th,.salary-sheet td{padding:1.9px 7px!important}.salary-sheet .sheet-logo{height:96px!important}.salary-sheet header{gap:6px!important}.salary-sheet .sheet-letter{gap:4px!important;margin-top:8px!important}.salary-sheet .sheet-signatory{margin-top:12px!important}.sheet-detailed .sheet-logo{height:72px!important}.sheet-detailed,.sheet-detailed table{font-size:8.6pt!important;line-height:1.3!important}.sheet-detailed table{margin-top:5px!important}.sheet-detailed th,.sheet-detailed td{padding:1.5px 7px!important}.sheet-detailed .sheet-sign td{height:7mm!important}.sheet-long,.sheet-long table{font-size:8pt!important;line-height:1.25!important}.sheet-long th,.sheet-long td{padding:1px 7px!important}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}"
  // Only WebKit knows this font value: every browser on an iPhone, and Safari on a Mac.
  + `@supports (font:-apple-system-body){.salary-sheet{min-height:0!important}${SHEET_PRINT_CLOSE}}`;
