import { hasPermission } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { useSectionTabs } from "@/components/shell/sectionChrome";
import { taskTabPath, taskTabs } from "@/features/tasks/taskTabs";
import { TasksCalendar } from "@/features/tasks/TaskWeek";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

/** /tasks?view=calendar: dated work by day. */
export function TasksCalendarPage({ onNavigate, search }: Readonly<{ onNavigate: (path: string) => void; search: string }>) {
  const { access } = useAuth();
  const featureOpen = useFeatureOpen();
  const can = (key: "tasks.view_all" | "tasks.manage_team" | "supervision.view_all") => (access ? hasPermission(access, key) : false);
  const day = new URLSearchParams(search).get("day");
  useSectionTabs(taskTabs({ open: featureOpen, all: can("tasks.view_all"), assigningLeft: can("tasks.manage_team") && can("tasks.view_all"), importTasks: can("tasks.manage_team"), supervising: can("supervision.view_all"), selected: "calendar", onSelect: (target) => onNavigate("path" in target ? target.path : taskTabPath(target.tab)) }));
  if (!featureOpen("checklist_tasks.calendar")) return <PartUnavailable part="checklist_tasks.calendar" />;
  return <TasksCalendar initialDay={day} key={day ?? "today"} onNavigate={onNavigate} />;
}
