import { useEffect, useState } from "react";
import type { DelegatedWorkRow } from "@jewelos/core";
import { loadHomeCalendar, type HomeCalendarTask } from "@jewelos/data/home/calendar";
import type { HomeTask } from "@/features/analytics/types";

/** One row on Home's calendar card. */
export type CalendarItem = Readonly<{
  id: string;
  title: string;
  due: string;
  overdue: boolean;
  priority: string | null;
  /** Given by the person to someone else. */
  delegated: boolean;
  assignees: string | null;
}>;

/**
 * Before migration 0530 the card has no single source: it joins the person's
 * own open tasks (Home summary, first ten) with the open tasks they delegated
 * ("Delegated by you"). A task in both lists is shown once, as their own.
 */
export function fallbackCalendarItems(own: readonly HomeTask[], delegated: readonly DelegatedWorkRow[]): CalendarItem[] {
  const items = new Map<string, CalendarItem>();
  for (const task of own) {
    if (task.status === "completed" || !task.due_at) continue;
    items.set(task.id, { id: task.id, title: task.title, due: task.due_at, overdue: task.overdue, priority: task.priority, delegated: false, assignees: null });
  }
  for (const row of delegated) {
    if (row.completed_at || !row.due || items.has(row.task_id)) continue;
    items.set(row.task_id, { id: row.task_id, title: row.title, due: row.due, overdue: row.overdue, priority: row.priority, delegated: true, assignees: row.assignees });
  }
  return [...items.values()].sort((a, b) => a.due.localeCompare(b.due));
}

const fromServer = (task: HomeCalendarTask): CalendarItem => ({ id: task.id, title: task.title, due: task.due, overdue: task.overdue, priority: task.priority, delegated: task.delegated, assignees: task.assignees });

/**
 * The open tasks due in the shown week that the person does or gave to someone
 * else (get_home_calendar, migration 0530): the same tasks the Google Calendar
 * sync writes. Null while loading, when the function is not applied yet, or on
 * a failure, so the card falls back to its older sources.
 */
export function useHomeCalendar(profileId: string | undefined, from: string, to: string, refreshSignal: number): readonly CalendarItem[] | null {
  const [state, setState] = useState<{ key: string; items: readonly CalendarItem[] | null } | null>(null);
  const key = `${profileId}|${from}|${to}`;
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadHomeCalendar(from, to, controller.signal)
      .then((tasks) => { if (!controller.signal.aborted) setState({ key, items: tasks ? tasks.map(fromServer) : null }); })
      .catch(() => { if (!controller.signal.aborted) setState({ key, items: null }); });
    return () => controller.abort();
  }, [profileId, from, to, key, refreshSignal]);
  return state && state.key === key ? state.items : null;
}
