import { useCallback, useEffect, useMemo, useState } from "react";
import { Hand, Play } from "@/components/icons";
import { toast } from "sonner";
import { ANYTIME_HINT, ANYTIME_TAG, anytimeDutiesToOffer, type OnDemandDuty } from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { loadMyOnDemandDuties, startOnDemandDuty } from "@/features/tasks/api";
import { errorMessage } from "@/lib/format";

const SEARCH_FROM = 8;

/** The tag every anytime task carries, in the list and on its own card: plain words, the same everywhere (0629). */
export function AnytimeTag({ label }: Readonly<{ label?: string | undefined }>) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <span className="inline-flex items-center gap-1 rounded-full bg-tint-gold px-2 py-0.5 font-semibold text-tint-gold-ink"><Hand aria-hidden className="size-3.5" />{ANYTIME_TAG}</span>
      <span className="font-medium text-task-text-muted">{ANYTIME_HINT}{label ? ` · ${label}` : ""}</span>
    </span>
  );
}

/**
 * Anytime duties (As Required, Per Customer, After Visit, ...) at the end of the employee's task list (migration 0629):
 * the same list, after every dated task, each tagged "Anytime · Only if needed today". "Do it today" starts today's
 * task and opens it; it then sits in the list above, still tagged and still last. Doing it counts; not doing it never
 * counts and is never late. A duty with an open task today is not offered again here (that task is in the list).
 */
export function OnDemandDutiesPanel({ reloadKey, onOpenTask, onLoaded, showCards = true }: Readonly<{
  reloadKey: number;
  /** False on a page before the list's last one: the duties still load (for the tags), the cards wait for the end. */
  showCards?: boolean;
  onOpenTask: (taskId: string) => void;
  onLoaded?: (duties: readonly OnDemandDuty[]) => void;
}>) {
  const [duties, setDuties] = useState<OnDemandDuty[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [startingId, setStartingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await loadMyOnDemandDuties();
      setDuties(loaded); setError(null); onLoaded?.(loaded);
    } catch (caught) { setError(errorMessage(caught)); onLoaded?.([]); }
  }, [onLoaded]);
  useEffect(() => { void load(); }, [load, reloadKey]);

  const offered = useMemo(() => anytimeDutiesToOffer(duties), [duties]);
  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase("en-IN");
    return needle ? offered.filter((duty) => `${duty.title} ${duty.triggerLabel}`.toLocaleLowerCase("en-IN").includes(needle)) : offered;
  }, [offered, search]);

  const start = async (duty: OnDemandDuty) => {
    setStartingId(duty.templateId);
    try {
      const taskId = await startOnDemandDuty(duty.templateId);
      toast.success(`${duty.title}: started for today.`);
      onOpenTask(taskId);
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setStartingId(null);
    }
  };

  if (error) return <div className="mt-3"><Notice tone="danger">{error}</Notice></div>;
  if (offered.length === 0 || !showCards) return null;

  return (
    <section aria-label="As-needed tasks" className="mt-4" data-testid="anytime-duties">
      <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 px-1 text-sm font-semibold text-task-text">
        As-needed tasks <span className="text-xs font-medium text-task-text-muted">{ANYTIME_HINT}</span>
      </h2>
      {offered.length >= SEARCH_FROM ? <input
        aria-label="Search as-needed tasks"
        className="mb-2 min-h-11 w-full rounded-lg border border-task-border bg-task-bg px-3 text-sm text-task-text placeholder:text-task-text-muted"
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search as-needed tasks"
        type="search"
        value={search}
      /> : null}
      <ul className="flex flex-col divide-y divide-task-border overflow-hidden rounded-2xl border border-dashed border-task-border bg-task-bg">
        {visible.map((duty) => <li className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-4" key={duty.templateId}>
          <div className="min-w-0 flex-1">
            <p className="break-words text-[15px] font-semibold text-task-text">{duty.title}</p>
            <div className="mt-1"><AnytimeTag label={duty.triggerLabel} /></div>
            {duty.completedToday > 0 ? <p className="mt-1 text-xs font-medium text-success">Done {duty.completedToday === 1 ? "once" : `${duty.completedToday} times`} today</p> : null}
          </div>
          <Button aria-label={`${duty.completedToday > 0 ? "Do again" : "Do it today"}: ${duty.title}`} className="min-h-11 self-start sm:self-center" disabled={startingId !== null}
            onClick={() => void start(duty)} variant={duty.completedToday > 0 ? "secondary" : "primary"}>
            <Play className="size-4" />{startingId === duty.templateId ? "Starting…" : duty.completedToday > 0 ? "Do again" : "Do it today"}
          </Button>
        </li>)}
        {visible.length === 0 ? <li className="px-3 py-3 text-sm text-task-text-muted">No as-needed task matches this search.</li> : null}
      </ul>
    </section>
  );
}
