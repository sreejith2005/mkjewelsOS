import { taskListPath, type TaskWorkspaceView } from "@jewelos/core";
import { CalendarDays, CheckCircle2, Eye, FileUp, ListChecks, Send, ShieldCheck, UserPlus, Workflow } from "@/components/icons";
import type { SectionTab } from "@/components/shell/sectionChrome";

export const TASKS_CALENDAR_PATH = "/tasks?view=calendar";
export type TaskTab = TaskWorkspaceView | "calendar" | "supervising";

/** The pages of Tasks, as Classic's bars show them. Which ones a person gets is decided by the caller's permissions. */
export function taskTabs({ all, assigningLeft, counts = {}, importTasks, onSelect, open = () => true, selected, supervising, supervisingCount }: Readonly<{
  all: boolean; assigningLeft: boolean; counts?: Partial<Record<TaskWorkspaceView, number | undefined>>; importTasks: boolean;
  onSelect: (target: Readonly<{ tab: TaskTab } | { path: string }>) => void; selected: TaskTab | null; supervising: boolean; supervisingCount?: number | undefined;
  /** Developer Mode's parts (checklist_tasks.<tab>, 0607): a tab switched off there is left out. */
  open?: (part: string) => boolean;
}>): readonly SectionTab[] {
  const tab = (key: TaskTab, label: string, Icon: SectionTab["Icon"], phoneOrder: number, badge?: number): SectionTab => ({ key, label, Icon, phoneOrder, badge, selected: selected === key, onSelect: () => onSelect({ tab: key }) });
  const page = (key: string, label: string, Icon: SectionTab["Icon"], path: string, phoneOrder: number): SectionTab => ({ key, label, Icon, phoneOrder, selected: false, onSelect: () => onSelect({ path }) });
  return [
    tab("mine", "My tasks", CheckCircle2, 0, counts.mine), tab("delegated", "Given by me", Send, 1, counts.delegated), tab("inLoop", "In Loop", Eye, 4, counts.inLoop), tab("fms", "FMS", Workflow, 2, counts.fms),
    tab("calendar", "Calendar", CalendarDays, 3),
    ...(all ? [tab("all", "All tasks", ListChecks, 5, counts.all)] : []),
    ...(supervising ? [tab("supervising", "Supervising", ShieldCheck, 6, supervisingCount)] : []),
    ...(assigningLeft ? [page("assigning_left", "Assigning Left", UserPlus, "/tasks/assigning-left", 7)] : []),
    ...(importTasks ? [page("import", "Bulk Import", FileUp, "/tasks/import", 8)] : []),
  ].filter((item) => !TASK_TAB_PARTS.has(item.key) || open(`checklist_tasks.${item.key}`));
}

/** The Tasks tabs that are Developer Mode parts; Assigning Left and Bulk Import follow the section. */
export const TASK_TAB_PARTS: ReadonlySet<string> = new Set<TaskTab>(["mine", "delegated", "inLoop", "fms", "all", "supervising", "calendar"]);
export const taskTabPath = (tab: TaskTab) => tab === "calendar" ? TASKS_CALENDAR_PATH : tab === "supervising" ? "/tasks?view=supervising" : taskListPath({ view: tab });
