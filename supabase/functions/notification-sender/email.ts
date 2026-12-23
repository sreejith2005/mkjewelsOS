// The reminder email: everything the person needs about the work, in plain English, times in IST.
export type EmailPayload = Readonly<{
  to: string; recipient: string | null; coordinator: string | null; remark: string | null; link: string | null; due_at: string | null; sent_at: string;
  kind: string; title: string; description?: string | null; priority?: string | null; status?: string | null; assigned_by?: string | null; assigned_to?: string | null;
  department?: string | null; branch?: string | null; category?: string | null; assigned_at?: string | null; original_due_at?: string | null;
  workflow?: string | null; step?: string | null; reference?: string | null; work_item?: string | null;
  needs?: readonly string[]; attachments?: number; checklist?: readonly Readonly<{ text: string; done: boolean }>[];
}>;
export type EmailMessage = Readonly<{ to: string; subject: string; text: string; html: string }>;

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
const label = (value: string) => { const words = value.replace(/_/g, " "); return words.charAt(0).toUpperCase() + words.slice(1); };
export const istTime = (value: string | null | undefined): string | null => {
  if (!value || Number.isNaN(Date.parse(value))) return null;
  return `${new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} IST`;
};

export function renderReminderEmail(work: EmailPayload, appUrl: string, now = Date.now()): EmailMessage {
  const overdue = work.due_at !== null && Date.parse(work.due_at) < now;
  const due = istTime(work.due_at);
  const from = work.coordinator ?? "Your Process Coordinator";
  const title = oneLine(work.title);
  // Only a path inside JewelOS becomes a link.
  const url = work.link && /^\/(?!\/)[^\\\s]*$/.test(work.link) ? `${appUrl}${work.link}` : appUrl;
  const rows = ([
    ["Work", work.kind], ["Due", due ? `${due}${overdue ? " (overdue)" : ""}` : null], ["First due", istTime(work.original_due_at)],
    ["Status", overdue && work.status !== "in_progress" ? "Overdue" : work.status ? label(work.status) : null], ["Priority", work.priority ? label(work.priority) : null],
    ["Workflow", work.workflow], ["Step", work.step], ["Reference", work.reference], ["For", work.work_item],
    ["Given by", work.assigned_by], ["Assigned to", work.assigned_to], ["Assigned on", istTime(work.assigned_at)],
    ["Department", work.department], ["Branch", work.branch], ["Category", work.category],
    ["To complete it, add", work.needs?.length ? work.needs.join(", ") : null], ["Attachments", work.attachments ? `${work.attachments} in JewelOS` : null],
  ] as const).filter((row): row is readonly [typeof row[0], string] => Boolean(row[1]));
  const intro = `${from} sent you a reminder. ${overdue ? "This work is overdue." : due ? "This work is due." : "This work is open."}`;
  const checklist = work.checklist ?? [];
  const plain = [
    `Hello ${work.recipient ?? ""}`.trim() + ",", "", intro, "", title, ...(work.remark ? ["", `Note from ${from}: ${work.remark}`] : []), "",
    ...rows.map(([name, value]) => `${name}: ${oneLine(value)}`), ...(work.description ? ["", "Details:", work.description] : []),
    ...(checklist.length ? ["", "Checklist:", ...checklist.map((item) => `[${item.done ? "x" : " "}] ${oneLine(item.text)}`)] : []), "", `Open in JewelOS: ${url}`,
  ].join("\n");
  const paragraph = (value: string) => escape(value).replace(/\r?\n/g, "<br>");
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f5f7fa;font-family:Arial,Helvetica,sans-serif;color:#262422">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e3e6ea;border-radius:12px"><tr><td style="padding:24px">
<p style="margin:0 0 12px;font-size:15px">Hello ${escape(work.recipient ?? "")},</p>
<p style="margin:0 0 16px;font-size:15px">${escape(intro)}</p>
<h1 style="margin:0 0 8px;font-size:21px;line-height:1.3">${escape(title)}</h1>
${due ? `<p style="margin:0 0 16px;font-size:16px;font-weight:bold;color:${overdue ? "#b3261e" : "#262422"}">${overdue ? "Was due" : "Due"} ${escape(due)}</p>` : ""}
${work.remark ? `<p style="margin:0 0 16px;padding:12px;background:#faf5e8;border-radius:8px;font-size:15px"><strong>Note from ${escape(from)}:</strong><br>${paragraph(work.remark)}</p>` : ""}
<p style="margin:0 0 20px"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;background:#262422;color:#ffffff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:bold">Open in JewelOS</a></p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${rows.map(([name, value]) => `<tr><td style="padding:7px 12px 7px 0;color:#5f6368;vertical-align:top;width:38%;border-top:1px solid #eef0f2">${escape(name)}</td><td style="padding:7px 0;vertical-align:top;border-top:1px solid #eef0f2">${escape(value)}</td></tr>`).join("")}</table>
${work.description ? `<h2 style="margin:20px 0 6px;font-size:15px">Details</h2><p style="margin:0;font-size:14px;line-height:1.5">${paragraph(work.description)}</p>` : ""}
${checklist.length ? `<h2 style="margin:20px 0 6px;font-size:15px">Checklist</h2><ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.6">${checklist.map((item) => `<li>${escape(item.text)}${item.done ? " (done)" : ""}</li>`).join("")}</ul>` : ""}
</td></tr></table></td></tr></table></body></html>`;
  return { to: work.to, subject: oneLine(`${overdue ? "Overdue" : "Reminder"}: ${title}`).slice(0, 180), text: plain, html };
}

export function renderTestEmail(to: string, name: string): EmailMessage {
  const body = "Email from JewelOS is working. When a Process Coordinator sends a reminder, the person gets an email with the full details of the task.";
  return { to, subject: "JewelOS email is working", text: `Hello ${name},\n\n${body}`, html: `<p>Hello ${escape(name)},</p><p>${body}</p>` };
}
