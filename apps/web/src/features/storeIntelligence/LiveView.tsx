import { useEffect, useRef, useState } from "react";
import { formatAudioOffset, istTime, mergeLive, speakerName, type LiveChat, type LiveFeed, type LiveNow, type SiMe } from "@jewelos/core";
import type { WorkspaceError } from "@jewelos/data";
import { fetchLiveChat } from "@jewelos/data/recordingLive";
import { ChevronLeft } from "@/components/icons";
import { Chip } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Dot, Spoken, TextChoice, Words, type TextView } from "./ChatSide";
import { AlertGroups } from "./AlertGroups";
import { MyAlerts, PastAlertsPanel } from "./MyAlerts";
import { PeopleBar } from "./PeopleBar";
import { siPath } from "./routes";
import { EmptyState, ErrorState, Panel, SkeletonRows } from "./ui";
import type { LoadState } from "./useLoad";

const STATE = { live: ["Live", "rose"], paused: ["Paused", "amber"], ended: ["Ended", "slate"] } as const;
const State = ({ of }: { of: LiveChat["state"] }) => <Chip tone={STATE[of][1]}>{of === "live" ? <span aria-hidden className="size-2 animate-pulse rounded-full bg-danger motion-reduce:animate-none" /> : null}{STATE[of][0]}</Chip>;

/** Who needs somebody now, every other chat that is going on in the stores of this person, and the alerts of the last days. */
export function LiveView({ live: { data, error, reload }, me, navigate }: { live: LoadState<LiveNow | null>; me: LoadState<SiMe | null>; navigate: (path: string) => void }) {
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <SkeletonRows label="Loading" rows={2} />;
  const calm = data.chats.filter((chat) => !chat.group?.list.length);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><PageTitle>Live</PageTitle>{me.data?.live ? <MyAlerts me={me.data} onSaved={me.reload} /> : null}</div>
    {data.live_on ? null : <Notice>Live text is switched off in Settings.</Notice>}
    {data.chats.length ? <><AlertGroups chats={data.chats} onChanged={reload} onOpen={(id) => navigate(siPath.live(id))} />
      {calm.length ? <Panel title="Going on"><ul className="divide-y divide-task-border">{calm.map((chat) => <li key={chat.id}><button className="flex min-h-16 w-full items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-task-muted" onClick={() => navigate(siPath.live(chat.id))} type="button">
        <span className="min-w-0 flex-1"><span className="block truncate font-bold text-task-text">{chat.employee_name}</span><span className="block truncate text-[13px] text-task-text-muted">{chat.branch_name}, since {istTime(chat.started_at)}</span>{chat.last_line ? <span className="mt-1 line-clamp-2 text-sm text-task-text">{chat.last_line.text}</span> : null}</span>
        <State of={chat.state} />
      </button></li>)}</ul></Panel> : null}</> : <EmptyState title="No chat is going on" />}
    <PastAlertsPanel navigate={navigate} />
  </div>;
}

/** Asks every 2.5 seconds for what is new, until the chat has ended and its last words are in. */
function useFeed(sessionId: string) {
  const [feed, setFeed] = useState<LiveFeed | null>(null); const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0); const known = useRef<LiveFeed | null>(null);
  useEffect(() => {
    let active = true; let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      let again = true;
      try {
        const next = await fetchLiveChat(sessionId, known.current?.rev ?? 0);
        if (!active) return;
        known.current = mergeLive(known.current, next); setFeed(known.current); setError(null);
        again = next.chat.state !== "ended" || next.chat.text === "on";
      } catch (cause) { if (!active) return; setError((cause as Error).message); again = (cause as WorkspaceError).kind !== "denied"; }
      if (again) timer = setTimeout(() => void ask(), document.hidden ? 10_000 : 2500);
    };
    void ask();
    return () => { active = false; clearTimeout(timer); };
  }, [sessionId, nonce]);
  return { feed, error, reload: () => setNonce((n) => n + 1) };
}

export function LiveChatView({ sessionId, navigate }: { sessionId: string; navigate: (path: string) => void }) {
  const { feed, error, reload } = useFeed(sessionId);
  const [view, setView] = useState<TextView>("english"); const [follow, setFollow] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { if (follow) list.current?.scrollTo?.({ top: list.current.scrollHeight }); }, [feed, follow, view]);
  if (!feed) return error ? <ErrorState message={error} onRetry={reload} /> : <SkeletonRows label="Loading" rows={4} />;
  const { chat, lines, alerts } = feed; const ended = chat.state === "ended";
  return <div className="space-y-4">
    <div className="flex items-center gap-2">
      <Button aria-label="All live chats" className="size-11 shrink-0 p-0" onClick={() => navigate(siPath.live())} type="button" variant="ghost"><ChevronLeft aria-hidden /></Button>
      <div className="min-w-0 flex-1"><PageTitle>{chat.employee_name}</PageTitle><p className="truncate text-sm text-task-text-muted">{chat.branch_name}, since {istTime(chat.started_at)}</p></div>
      <State of={chat.state} />
    </div>
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {ended ? <Notice><div className="flex flex-wrap items-center justify-between gap-2">This chat has ended.<Button onClick={() => navigate(siPath.conversation(sessionId))} type="button">Open chat</Button></div></Notice>
      : chat.text !== "on" ? <Notice>{chat.text === "speech_no_credit" ? "The speech service has no credit left, so there is no live text." : "There is no live text for this chat."} It is still being recorded.</Notice> : null}
    <div className={cn("grid gap-4", alerts.length && "lg:grid-cols-[2fr_1fr]")}>
      {alerts.length ? <div className="lg:order-2"><AlertGroups chats={[chat]} onChanged={reload} /></div> : null}
      <Panel action={<TextChoice onChange={setView} value={view} />} title="What is being said">
        <PeopleBar decides={feed.decides ?? null} onChanged={reload} people={feed.people ?? []} sessionId={sessionId} />
        {lines.length ? <div className="relative"><ol className="max-h-[62vh] space-y-3 overflow-y-auto overscroll-contain" onScroll={(event) => { const box = event.currentTarget; setFollow(box.scrollHeight - box.scrollTop - box.clientHeight < 60); }} ref={list} tabIndex={0}>{lines.map((line) => <li key={line.n}>
          <div className="flex items-center gap-2 text-[13px]"><span className="tabular-nums text-task-text-muted">{formatAudioOffset(line.start_ms)}</span><Dot of={line.speaker} /><span className="min-w-0 truncate font-bold text-task-text">{speakerName(line, { salesperson: chat.employee_name, people: feed.people ?? [] })}</span><Spoken in={line} /></div>
          <Words of={line} view={view} />
        </li>)}</ol>
          {follow ? null : <Button className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-lift" onClick={() => setFollow(true)} type="button">Newest</Button>}</div> : <p className="text-sm text-task-text-muted">{ended ? "Nothing was heard." : "Listening…"}</p>}
      </Panel>
    </div>
  </div>;
}
