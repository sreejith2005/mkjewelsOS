import { chatTitle, conversationStatus, formatDuration, istTime, type ConversationCard } from "@jewelos/core";
import { Chip } from "@/components/kit";
import { cn } from "@/lib/utils";
import { OutcomeChip, ScorePill, StatusPill } from "./ui";

/** One conversation in a list. */
export function ChatRow({ card, onOpen, selected = false, showPerson, showDate = false }: { card: ConversationCard; onOpen: () => void; selected?: boolean; showPerson: boolean; showDate?: boolean }) {
  const status = conversationStatus(card);
  const day = showDate ? `${new Date(card.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}, ` : "";
  return <button aria-current={selected || undefined} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", selected && "xl:bg-tint-gold")} onClick={onOpen} type="button">
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-bold text-task-text">{chatTitle(card)}</span>
      <span className="block truncate text-[13px] text-task-text-muted">{[showPerson ? card.employee_name : null, showPerson ? card.branch_name : null, `${day}${istTime(card.created_at)}`, card.duration_ms ? formatDuration(card.duration_ms) : null].filter(Boolean).join(" · ")}</span>
    </span>
    <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
      {status.label === "Ready" ? null : <StatusPill status={status} />}
      {card.analysis?.review_state === "flag" ? <Chip tone="rose">Flagged</Chip> : null}
      <OutcomeChip outcome={card.outcome} />
      <ScorePill managerScored={card.analysis?.manager_scored ?? false} score={card.analysis?.score ?? null} />
    </span>
  </button>;
}
