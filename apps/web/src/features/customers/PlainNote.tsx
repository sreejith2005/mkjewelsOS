import { useState } from "react";
import { plainNote } from "@jewelos/core/plainWords";
import { cn } from "@/lib/utils";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** A remark as people read it: a form's answers as question and answer, long capitals as normal text. The stored text is one press away. */
export function PlainNote({ text, names = [], className }: { text: string; names?: readonly (string | null | undefined)[]; className?: string }) {
  const [written, setWritten] = useState(false);
  const note = plainNote(text, today(), names);
  return (
    <div className={cn("min-w-0 break-words", className)}>
      {written ? <p className="whitespace-pre-wrap">{text}</p>
        : note.text !== null ? <p className="whitespace-pre-wrap">{note.text}</p>
        : note.answers.length ? (
          <dl className="space-y-1">{note.answers.map((item, index) => <div key={index}><dt className="inline text-task-text-muted">{item.question}{item.question.endsWith("?") ? " " : ": "}</dt><dd className="inline whitespace-pre-wrap">{item.answer}</dd></div>)}</dl>
        ) : <p className="text-task-text-muted">The form was sent without answers.</p>}
      {note.changed ? <button aria-pressed={written} className="min-h-8 text-[13px] font-semibold text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setWritten(!written)} type="button">{written ? "Show in plain words" : "Show as written"}</button> : null}
    </div>
  );
}
/** One line of it, for a closed row. */
export function plainLine(text: string): string {
  const note = plainNote(text, today());
  return note.text ?? note.answers.map((item) => `${item.question}${item.question.endsWith("?") ? "" : ":"} ${item.answer}`).join(". ");
}
