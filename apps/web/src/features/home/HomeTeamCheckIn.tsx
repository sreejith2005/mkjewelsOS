import { useEffect, useState } from "react";
import { teamCheckIns, type TeamToday } from "@jewelos/core/attendance";
import { loadTeamToday } from "@jewelos/data/attendance/api";
import { CheckCircle2, ChevronRight } from "@/components/icons";
import { Card, Chip, LinkButton, Progress, Segmented } from "@/components/kit";
import { PersonAvatar } from "@/features/profile/PersonAvatar";

const SHOWN = 6;

/**
 * Who has not checked in yet, for a Process Coordinator: the people of their departments first, or everyone (0664).
 * The database decides who may see it and answers null for anyone else, so nothing shows then, nor when the read fails:
 * the same people are under Attendance > Team. A check-in anywhere refreshes Home, so a name leaves by itself.
 */
export function HomeTeamCheckIn({ onNavigate, refreshSignal }: Readonly<{ onNavigate: (path: string) => void; refreshSignal: number }>) {
  const [team, setTeam] = useState<TeamToday | null>(null);
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [all, setAll] = useState(false);
  useEffect(() => {
    let active = true;
    loadTeamToday().then((value) => { if (active) setTeam(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [refreshSignal]);
  if (!team?.people.length) return null;
  const hasMine = team.people.some((person) => person.mine);
  const { checkedIn, off, waiting } = teamCheckIns(hasMine && scope === "mine" ? team.people.filter((person) => person.mine) : team.people);
  const shown = all ? waiting : waiting.slice(0, SHOWN);
  return (
    <Card action={<LinkButton onClick={() => onNavigate("/attendance?tab=team")}>Team attendance<ChevronRight size={14} /></LinkButton>} title="Not checked in yet">
      {hasMine ? <Segmented label="Whose check-ins" onChange={(next) => { setScope(next); setAll(false); }} options={[{ id: "mine", label: "My departments" }, { id: "all", label: "Everyone" }]} value={scope} /> : null}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-task-text-muted">
        {([["not checked in", waiting.length], ["checked in", checkedIn.length], ["on leave, off or on duty", off.length]] as const).map(([label, count]) => <span key={label}><b className="tabular-nums text-task-text">{count}</b> {label}</span>)}
      </p>
      <Progress className="mt-2" done={checkedIn.length} tone="bg-hero-green" total={checkedIn.length + waiting.length} />
      {waiting.length ? <ul aria-label="Not checked in yet" className="mt-2 grid gap-x-6 sm:grid-cols-2">
        {shown.map((person) => <li className="flex min-h-[3.75rem] items-center gap-3 border-b border-task-border/70 py-2" key={person.id}>
          <PersonAvatar id={person.id} name={person.name} size={38} />
          <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-bold leading-5 text-task-text">{person.name}</span><span className="block break-words text-[13px] text-task-text-muted">{[person.department, person.branch].filter(Boolean).join(" · ")}</span></span>
          {person.status === "absent" ? <Chip tone="rose">Absent</Chip> : null}
        </li>)}
      </ul> : <p className="flex items-center gap-2 py-5 text-sm text-task-text-muted"><CheckCircle2 aria-hidden className="shrink-0 text-success" size={20} weight="fill" />Everyone who has to check in is in.</p>}
      {waiting.length > SHOWN ? <button aria-expanded={all} className="mt-1 min-h-11 w-full rounded-lg text-sm font-semibold text-gold-secondary hover:bg-gold/10" onClick={() => setAll((value) => !value)} type="button">{all ? "Show fewer" : `Show ${waiting.length - SHOWN} more`}</button> : null}
    </Card>
  );
}
