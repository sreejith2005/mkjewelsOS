import { useEffect, useState } from "react";
import { BellRinging } from "@/components/icons";
import { Button, Notice } from "@/components/ui";
import { loadSenderStatus, startSender, type SenderStatus } from "@jewelos/data/notifications/sender";

/** Notifications > Reminders: are phone alerts and reminder emails going out, and who cannot get them. */
export function SenderStatusCard() {
  const [status, setStatus] = useState<SenderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Readonly<{ tone: "danger" | "success"; text: string }> | null>(null);
  useEffect(() => {
    let alive = true;
    loadSenderStatus().then((next) => { if (alive) setStatus(next); })
      .catch((caught: unknown) => { if (alive) setMessage({ tone: "danger", text: caught instanceof Error ? caught.message : "The sending status could not be loaded" }); });
    return () => { alive = false; };
  }, []);
  const start = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await startSender();
      setMessage(result.email_error ? { tone: "danger", text: `Phone alerts are on. ${result.email_error}` }
        : { tone: "success", text: result.test_sent_to ? `Phone alerts and email are on. A test email was sent to ${result.test_sent_to}.` : "Phone alerts and email are on. To receive a test, try during alert hours and check your official email setting." });
      setStatus(await loadSenderStatus());
    } catch (caught) { setMessage({ tone: "danger", text: caught instanceof Error ? caught.message : "Sending could not be started" }); }
    finally { setBusy(false); }
  };
  const figure = (label: string, value: string, tone = "text-task-text") => <div><dt className="text-xs text-task-text-muted">{label}</dt><dd className={tone}>{value}</dd></div>;
  return (
    <article className="ds-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-extrabold tracking-[-0.02em] text-task-text"><BellRinging aria-hidden className="size-4 text-task-accent" /> Phone alerts and email</h2>
        {status?.can_start ? <Button disabled={busy} onClick={() => void start()} type="button" variant={status.started && status.email_ready ? "secondary" : "primary"}>{busy ? "Checking…" : status.started ? "Check and send me a test email" : "Start"}</Button> : null}
      </div>
      {message ? <div className="mt-3" role="status"><Notice tone={message.tone}>{message.text}</Notice></div> : null}
      {status ? <>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {figure("Phone alerts", status.started ? "On" : "Not started", status.started ? "font-semibold text-success" : "font-semibold text-danger")}
          {figure("Email", status.email_ready ? "On" : "Not set up", status.email_ready ? "font-semibold text-success" : "font-semibold text-danger")}
          {figure("People with phone alerts on", `${status.people_with_phone} of ${status.people}`)}
          {figure("Emails, last 7 days", `${status.emails_sent} sent${status.emails_waiting ? ` · ${status.emails_waiting} waiting` : ""}${status.emails_failed ? ` · ${status.emails_failed} failed` : ""}`)}
        </dl>
        {status.last_error ? <p className="mt-2 text-sm text-danger">{status.last_error}</p> : null}
        {status.without_email.length ? <p className="mt-2 text-sm text-task-text-muted">No official email in Users: {status.without_email.join(", ")}</p> : null}
      </> : null}
    </article>
  );
}
