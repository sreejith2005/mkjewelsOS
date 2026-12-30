import { PageTitle, useSectionTabs } from "@/components/shell/sectionChrome";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ClipboardList, ListChecks, Plus, RefreshCw, SquaresFour, UsersThree, CheckCheck, type IconType } from "@/components/icons";
import { toast } from "sonner";
import {
  canManageTaskTemplates, canSelectTaskControlBranch, canViewTaskControl,
  taskControlShowsSearch, taskControlTabsFor,
  TASK_CONTROL_TAB_DESCRIPTIONS,
  type Json, type TaskWorkKindFilter, hasPermission, isOnDemandSchedule, taskWorkKind,
} from "@jewelos/core";
import { supabase } from "@jewelos/api-client";
import { useAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { ErrorPanel, LoadingPanels } from "@/features/analytics/components";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { TaskTemplateForm } from "@/features/tasks/TaskForms";
import { createDelegationTask, loadAvailabilityUsers, loadTaskAuthoringReferenceData, startOnDemandDuty, uploadTaskAttachment, type TaskReferenceData, type TaskTemplate, type TaskUser } from "@/features/tasks/api";
import { createScheduledTask, materializeRecurringTemplate, runRecurringTemplateNow, saveRecurringTemplate, setRecurringTemplateActive } from "@/features/recurringTodo/api";
import {
  deleteTaskTemplate, loadTaskTemplateDirectory, setTaskTemplateSchedule,
  type TaskTemplateDirectoryRow,
} from "@/features/taskTemplates/api";
import { fetchReportingOptions, fetchTaskControlSnapshot, type ReportingOptions, type TaskControlSnapshot } from "@/features/taskControl/api";
import { chipDay } from "@/features/taskControl/chipDay";
import { TaskControlFilterBar } from "@/features/taskControl/FilterBar";
import { TasksTab } from "@/features/taskControl/TasksTab";
import { TaskManagement } from "@/features/taskControl/TaskManagement";
import { FmsWorkCancelDialog } from "@/features/taskControl/FmsWorkCancelDialog";
import { FmsWorkDeleteDialog } from "@/features/taskControl/FmsWorkDeleteDialog";
import { BulkDeleteDialog, type BulkDeleteRequest } from "@/features/taskControl/BulkDeleteDialog";
import { ImportedTaskCleanupDialog } from "@/features/taskControl/ImportedTaskCleanupDialog";
import { CompanyTaskResetDialog } from "@/features/taskControl/CompanyTaskResetDialog";
import { TaskStatisticsResetDialog } from "@/features/taskControl/TaskStatisticsResetDialog";
import { TaskControlAdminMenu } from "@/features/taskControl/TaskControlAdminMenu";
import { CollapsibleFilters } from "@/components/CollapsibleFilters";
import { ReassignDialog, type ReassignRequest } from "@/features/taskControl/ReassignDialog";
import { OverviewTab } from "@/features/taskControl/OverviewTab";
import { PeopleTab } from "@/features/taskControl/PeopleTab";
import type { AssignedTask, AssignmentPerson, OffTask } from "@jewelos/core/taskAssignments";
import type { AssignedKind } from "@jewelos/core/taskType";
import type { EmployeeProgressRow } from "@/features/analytics/types";
import type { RecordsSelection } from "@/features/analytics/performance/RecordsDrawer";
import { lazyPage } from "@/lib/lazyPage";
import { TemplatesTab } from "@/features/taskControl/TemplatesTab";
import { ReviewTab } from "@/features/taskControl/ReviewTab";
import {
  RANGE_LABELS, defaultFilters, evidenceFilter, initialFiltersFromSearch, rangeIsValid, recordsFilter, reportCohort, reportPeriodFilters, tenantToday,
  type TaskControlFilters, type TaskControlTab,
} from "@/features/taskControl/filters";
import type { TaskRow, TaskView } from "@/features/taskEvidence/types";
import { errorMessage } from "@/lib/format";
import { replaceUrl, useBackTab } from "@/lib/backStack";
import { PartUnavailable, useFeatureOpen, useOpenTab } from "@/lib/features";

// A person's full report opens over Task Control (owner, 2026-12-09) instead of only filtering the tables.
const PersonReportSheet = lazyPage("person-report", () => import("@/features/people/PersonReportSheet").then((module) => ({ default: module.PersonReportSheet })));

const AssignedTab = lazyPage("task-control-assigned", () => import("@/features/taskControl/AssignedTab").then((module) => ({ default: module.AssignedTab })));
const TaskBulkImportPage = lazyPage("task-bulk-import", () => import("@/pages/TaskBulkImportPage").then((module) => ({ default: module.TaskBulkImportPage })));
const TaskComposer = lazyPage("task-composer", () => import("@/features/tasks/TaskComposer").then((module) => ({ default: module.TaskComposer })));

const RecordsDrawer = lazyPage("task-control-records", () => import("@/features/analytics/performance/RecordsDrawer").then((module) => ({ default: module.RecordsDrawer })));

/** What the actions on a repeating task need to know about it. */
type ScheduleRow = Pick<TaskTemplateDirectoryRow, "id" | "title" | "assignee_name" | "starts_on" | "is_active">;

const TAB_ICONS: Readonly<Record<TaskControlTab, IconType>> = { overview: SquaresFour, people: UsersThree, assigned: ClipboardList, tasks: ListChecks, review: CheckCheck };
const TAB_LABELS: Readonly<Record<TaskControlTab, string>> = {
  overview: "Overview",
  people: "People",
  assigned: "Assigned",
  tasks: "Tasks",
  review: "Review",
};

function initialTab(available: readonly TaskControlTab[]): TaskControlTab {
  const asked = new URLSearchParams(window.location.search).get("tab");
  // The Templates tab became part of Assigned (0672); older links still name it.
  const requested = available.find((item) => item === (asked === "templates" ? "assigned" : asked));
  return requested ? requested : (available[0] ?? "overview");
}

/** The tab lives in the URL so a deep link opens the panel it names. */
function rememberTab(tab: TaskControlTab) {
  const params = new URLSearchParams(window.location.search);
  params.set("tab", tab);
  replaceUrl(`${window.location.pathname}?${params}`);
}

/**
 * Task Control: one filtered workspace over the task templates directory, the
 * per-employee progress roll-up and the evidence workspace. They previously
 * lived in three places with three independent filter states, so no number on
 * one screen could be trusted against a number on another.
 */
export function TaskTemplatesPage({ onNavigate }: Readonly<{ onNavigate?: (path: string) => void }> = {}) {
  const { profile, access } = useAuth();
  const canAdministerTasks = access ? hasPermission(access, "tasks.view_all") : false;
  // Deleting tasks and templates is Super Admin's by default (tasks.delete, migration 0397); the server re-checks.
  const canDeleteTasks = access ? hasPermission(access, "tasks.delete") : false;
  const canResetCompanyTasks = access?.effectiveRole === "super_admin" && canAdministerTasks && canDeleteTasks;
  const role = profile?.user_role ?? "staff";
  const authorized = canViewTaskControl(role);
  const canManageTemplates = canManageTaskTemplates(role);
  // Tabs switched off in Developer Mode leave the row (0608).
  const featureOpen = useFeatureOpen();
  const tabs = useMemo<TaskControlTab[]>(() => taskControlTabsFor(role).filter((id) => featureOpen(`task_templates.${id}`)), [featureOpen, role]);

  const [tab, setTab] = useState<TaskControlTab>(() => initialTab(tabs));
  useOpenTab(tab, tabs, setTab);
  const [filters, setFilters] = useState<TaskControlFilters>(() => initialFiltersFromSearch(window.location.search));
  const [search, setSearch] = useState(filters.search);
  useEffect(() => { const timer = setTimeout(() => setSearch(filters.search), 250); return () => clearTimeout(timer); }, [filters.search]);
  const requestFilters = useMemo(() => ({ ...filters, search }), [filters.preset, filters.from, filters.to, filters.branch_id, filters.department_id, filters.user_profile_id, search]);
  const snapshotGeneration = useRef(0);
  const templatesGeneration = useRef(0);
  const [view, setView] = useState<TaskView>("all");
  // Tasks > "Anytime duties": the standing as-needed duties (templates), which have no dated task until started.
  const [dutiesSelected, setDutiesSelected] = useState(false);
  const [kind, setKind] = useState<TaskWorkKindFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [snapshot, setSnapshot] = useState<TaskControlSnapshot | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(true);

  const [templates, setTemplates] = useState<TaskTemplateDirectoryRow[]>([]);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  const [options, setOptions] = useState<ReportingOptions>({ branches: [], departments: [] });
  const [users, setUsers] = useState<TaskUser[]>([]);
  const [references, setReferences] = useState<TaskReferenceData | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TaskTemplate | null | undefined>(undefined);
  const [scheduling, setScheduling] = useState<ScheduleRow | null>(null);
  const [scheduleDate, setScheduleDate] = useState(tenantToday());
  const [managedTaskId, setManagedTaskId] = useState<string | null>(null);
  const [deletingRow, setDeletingRow] = useState<TaskRow | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [bulkDelete, setBulkDelete] = useState<BulkDeleteRequest | null>(null);
  const [importedCleanupOpen, setImportedCleanupOpen] = useState(false);
  const [companyResetOpen, setCompanyResetOpen] = useState(false);
  const [statisticsResetOpen, setStatisticsResetOpen] = useState(false);
  // `?reassign=1&user=<id>` (the Users page "Reassign tasks" button) opens the
  // dialog for that person's open work.
  const [reassign, setReassign] = useState<ReassignRequest | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("reassign") === "1" ? { selectedIds: null, fromUserId: params.get("user") ?? "" } : null;
  });
  const reassignNames = useMemo(() => ({
    branches: new Map(options.branches.map((item) => [item.id, item.name])),
    departments: new Map(options.departments.map((item) => [item.id, item.name])),
  }), [options]);
  const [reviewReload, setReviewReload] = useState(0);
  useEffect(() => { setSelectedTaskIds([]); }, [filters, view, kind, profile?.id, canAdministerTasks]);

  useEffect(() => {
    if (!authorized) return;
    void fetchReportingOptions().then(setOptions).catch(() => setOptions({ branches: [], departments: [] }));
    void loadAvailabilityUsers().then(setUsers).catch(() => setUsers([]));
  }, [authorized]);

  const loadSnapshot = useCallback(async () => {
    if (!authorized || tab === "review" || tab === "assigned") return;
    if (!rangeIsValid(requestFilters)) {
      setSnapshotError("Choose a date range that ends on or after it starts and spans at most 366 days.");
      setSnapshotLoading(false);
      return;
    }
    setSnapshotLoading(true);
    setSnapshotError(null);
    const request = ++snapshotGeneration.current;
    try {
      const next = await fetchTaskControlSnapshot(tab, requestFilters, view, page, pageSize, kind);
      if (request === snapshotGeneration.current) setSnapshot(next);
    } catch (caught) {
      if (request === snapshotGeneration.current) setSnapshotError(errorMessage(caught));
    } finally {
      if (request === snapshotGeneration.current) setSnapshotLoading(false);
    }
  }, [authorized, requestFilters, kind, page, pageSize, view, tab]);

  const loadTemplates = useCallback(async () => {
    if (!canManageTemplates || !(tab === "tasks" && dutiesSelected)) return;
    setTemplatesLoading(true);
    setTemplatesError(null);
    const request = ++templatesGeneration.current;
    try {
      const directory = await loadTaskTemplateDirectory({ search });
      if (request === templatesGeneration.current) setTemplates(directory.templates);
    } catch (caught) {
      if (request === templatesGeneration.current) setTemplatesError(errorMessage(caught));
    } finally {
      if (request === templatesGeneration.current) setTemplatesLoading(false);
    }
  }, [canManageTemplates, dutiesSelected, search, tab]);

  useEffect(() => { void loadSnapshot(); return () => { snapshotGeneration.current += 1; }; }, [loadSnapshot]);
  useEffect(() => { void loadTemplates(); return () => { templatesGeneration.current += 1; }; }, [loadTemplates]);

  const refresh = useCallback(async () => { setReviewReload((value) => value + 1); await Promise.all([loadSnapshot(), loadTemplates()]); }, [loadSnapshot, loadTemplates]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["tasks", "organization"], refresh });

  const changeTab = (next: TaskControlTab) => { setTab(next); rememberTab(next); };
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab = useBackTab("task-control", tab, changeTab, tabs);
  const changeFilters = (next: TaskControlFilters) => {
    setFilters(next);
    setPage(1);
  };
  const [reportPerson, setReportPerson] = useState<EmployeeProgressRow | null>(null);
  // The work behind a figure, read with the filter that produced the figure.
  const [records, setRecords] = useState<RecordsSelection | null>(null);
  const canSeeRecords = access ? hasPermission(access, "dashboard.view_team_performance") : false;
  // The server pins a manager to their own branch; the records and reports say so as well.
  const pinnedBranch = canSelectTaskControlBranch(role) ? null : profile?.branch_id ?? null;
  const goTo = onNavigate ?? ((path: string) => window.location.assign(path));
  // The templates directory already searched server-side; scope is applied here
  // because the directory row carries the same ids the shared filter selects.
  const visibleTemplates = useMemo(
    () => templates.filter((row) =>
      (!filters.branch_id || row.branch_id === filters.branch_id) &&
      (!filters.department_id || row.department_id === filters.department_id) &&
      (!filters.user_profile_id || row.assignee_user_id === filters.user_profile_id)),
    [templates, filters.branch_id, filters.department_id, filters.user_profile_id],
  );

  const dutyRows = useMemo(() => visibleTemplates.filter((row) => isOnDemandSchedule(row)), [visibleTemplates]);
  const showDuties = tab === "tasks" && dutiesSelected && canManageTemplates;

  const run = async (row: ScheduleRow, action: () => Promise<void>) => {
    setBusyId(row.id);
    setTemplatesError(null);
    try {
      await action();
      await refresh();
    } catch (caught) {
      const message = errorMessage(caught);
      setTemplatesError(message);
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const openEdit = async (row: Readonly<{ id: string }>) => {
    setBusyId(row.id);
    setTemplatesError(null);
    try {
      const [{ data, error: loadError }, nextReferences] = await Promise.all([
        supabase.from("task_templates").select("*").eq("id", row.id).maybeSingle(),
        loadTaskAuthoringReferenceData(),
      ]);
      if (loadError || !data) throw new Error(loadError?.message ?? "This task template is no longer available.");
      setReferences(nextReferences);
      setEditing(data);
    } catch (cause) {
      const message = errorMessage(cause);
      setTemplatesError(message);
      toast.error(message);
    } finally { setBusyId(null); }
  };

  // "/task-templates?tab=assigned&edit=<id>" (from a task's Edit dialog) opens that repeating task's editor once.
  const editRequested = useRef(false);
  useEffect(() => {
    if (editRequested.current || !canManageTemplates) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("edit");
    if (!id) return;
    editRequested.current = true;
    params.delete("edit");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
    void openEdit({ id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once when the page can edit templates
  }, [canManageTemplates]);

  // Assigned > "Add task": the same form as Create Task, already holding the person and the kind of task.
  const [assigning, setAssigning] = useState<{ person: AssignmentPerson; kind: AssignedKind } | null>(null);
  const openAssign = async (person: AssignmentPerson, assignedKind: AssignedKind) => {
    setBusyId("new");
    try { setReferences(await loadTaskAuthoringReferenceData()); setAssigning({ person, kind: assignedKind }); }
    catch (cause) { toast.error(errorMessage(cause)); }
    finally { setBusyId(null); }
  };

  const openNew = async () => {
    setBusyId("new");
    try { setReferences(await loadTaskAuthoringReferenceData()); setEditing(null); }
    catch (cause) { toast.error(errorMessage(cause)); }
    finally { setBusyId(null); }
  };

  const save = async (id: string | null, payload: Json) => {
    const templateId = await saveRecurringTemplate(id, payload);
    await materializeRecurringTemplate(templateId, payload);
    setEditing(undefined);
    toast.success(id ? "Task template updated" : "Task added successfully");
    await refresh();
  };

  const toggle = (row: ScheduleRow) =>
    void run(row, async () => {
      await setRecurringTemplateActive(row.id, !row.is_active);
      toast.success(row.is_active ? "Template deactivated" : "Template activated");
    });

  const assignNow = (row: ScheduleRow) =>
    void run(row, async () => {
      await startOnDemandDuty(row.id);
      toast.success(`Assigned now as high priority${row.assignee_name ? ` to ${row.assignee_name}` : ""}: ${row.title}`);
    });

  const runNow = (row: ScheduleRow) =>
    void run(row, async () => {
      await runRecurringTemplateNow(row.id, tenantToday());
      toast.success(`Run now finished for ${row.title}. Today's occurrence exists if the schedule falls today.`);
    });

  // Assigned > "More" on a repeating task or duty, and "Bulk upload" for a person.
  const [more, setMore] = useState<{ task: AssignedTask | OffTask; person: AssignmentPerson } | null>(null);
  const [bulkFor, setBulkFor] = useState<AssignmentPerson | null>(null);

  /** A Review tile opens the matching recurring work in the Tasks tab. */
  const openRecurringTasks = (next: TaskView) => {
    setKind("recurring");
    setView(next);
    setPage(1);
    selectTab("tasks");
  };

  const remove = (row: ScheduleRow) => {
    const confirmed = window.confirm(
      `Delete this task template: ${row.title}?\n\nPending, in-progress and overdue occurrences will also be removed. Completed work and history will be preserved.`,
    );
    if (!confirmed) return;
    void run(row, async () => {
      const result = await deleteTaskTemplate(row.id);
      toast.success(
        result.outcome === "deleted"
          ? `Task deleted. ${result.open_instances_removed} open occurrence(s) removed.`
          : `Task archived. ${result.open_instances_removed} open occurrence(s) removed, ${result.instances_preserved} completed record(s) preserved.`,
      );
    });
  };

  const openSchedule = (row: ScheduleRow) => {
    setScheduleDate(row.starts_on ?? tenantToday());
    setScheduling(row);
  };

  const saveSchedule = async () => {
    if (!scheduling) return;
    const row = scheduling;
    if (!scheduleDate) {
      toast.error("Select a start date.");
      return;
    }
    setScheduling(null);
    await run(row, async () => {
      await setTaskTemplateSchedule(row.id, scheduleDate);
      await materializeRecurringTemplate(row.id);
      toast.success("Schedule saved");
    });
  };

  const inFrame = useSectionTabs(authorized ? tabs.map((item) => ({ key: item, label: TAB_LABELS[item], Icon: TAB_ICONS[item], selected: tab === item, onSelect: () => selectTab(item) })) : []);
  if (!authorized) return <Notice tone="danger">Task Control is available only to authorized leaders.</Notice>;
  if (!tabs.length) return <PartUnavailable part="task_templates.overview" />;

  // Review and Assigned load and report their own data.
  const ownData = tab === "review" || tab === "assigned";
  const loading = ownData ? false : snapshotLoading || (showDuties && templatesLoading);
  const error = ownData ? null : snapshotError ?? (showDuties ? templatesError : null);

  return (
    <section data-focus-plain="" className={cn("space-y-4 pb-20 text-task-text md:pb-6", inFrame && "relative xl:[&>header+*]:!mt-0")}>
      {/* Header, tabs, filters and content share one left and right edge across the full width. */}
      <header className={inFrame ? "xl:absolute xl:right-0 xl:top-0 xl:z-10" : undefined} data-focus-pagehead="">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0">
              <PageTitle>Task Control</PageTitle>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageTemplates ? (
              <Button disabled={busyId === "new"} onClick={() => void openNew()}>
                <Plus className="size-4" />
                Add Task
              </Button>
            ) : null}
            <Button disabled={loading} onClick={() => void refresh()} variant="secondary">
              <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
              Refresh
            </Button>
            {tab === "tasks" && canResetCompanyTasks ? <TaskControlAdminMenu onDeleteImported={() => setImportedCleanupOpen(true)} onDeleteAll={() => setCompanyResetOpen(true)} onResetStatistics={() => setStatisticsResetOpen(true)} /> : null}
          </div>
        </div>
        {inFrame ? null : <nav aria-label="Task Control sections" data-focus-tabs="" className="scroll-x no-scrollbar -mx-4 mt-2 flex gap-1 px-4 sm:-mx-6 sm:px-6">
          {tabs.map((item) => (
            <button
              aria-current={tab === item ? "page" : undefined}
              className={
                tab === item
                  ? "relative min-h-11 shrink-0 px-3 text-sm font-semibold text-task-text after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-gold"
                  : "min-h-11 shrink-0 px-3 text-sm font-medium text-task-text-muted hover:text-task-text"
              }
              key={item}
              onClick={() => selectTab(item)}
              title={TASK_CONTROL_TAB_DESCRIPTIONS[item]}
              type="button"
            >
              {TAB_LABELS[item]}
            </button>
          ))}
        </nav>}
      </header>

      <div className="space-y-4">
        {tab === "assigned" ? null : <CollapsibleFilters id="task-control" summary={[
          filters.preset === "all_time" || filters.preset === "today" ? RANGE_LABELS[filters.preset] : `${RANGE_LABELS[filters.preset]} · ${chipDay(filters.from)} to ${chipDay(filters.to)}`,
          filters.branch_id ? options.branches.find((item) => item.id === filters.branch_id)?.name ?? "One branch" : "All branches",
          filters.department_id ? options.departments.find((item) => item.id === filters.department_id)?.name ?? "One department" : null,
          filters.user_profile_id ? users.find((item) => item.id === filters.user_profile_id)?.employee_name ?? "One person" : null,
          filters.search.trim() ? `“${filters.search.trim()}”` : null,
        ].filter(Boolean).join(" · ")}>
          <TaskControlFilterBar
            canSelectBranch={canSelectTaskControlBranch(role)}
            filters={filters}
            onChange={changeFilters}
            onReset={() => changeFilters(defaultFilters())}
            options={options}
            showSearch={taskControlShowsSearch(tab)}
            statisticsSince={snapshot && "progress" in snapshot ? snapshot.progress.statistics_since : null}
            users={users}
          />
        </CollapsibleFilters>}

        {loading ? <LoadingPanels count={4} />
          : error ? <ErrorPanel message={error} onRetry={() => void refresh()} />
          : tab === "assigned" ? (
            <Suspense fallback={<LoadingPanels count={3} />}><AssignedTab
              onAdd={canManageTemplates ? (person, assignedKind) => void openAssign(person, assignedKind) : undefined}
              onBulk={canManageTemplates && canAdministerTasks ? setBulkFor : undefined}
              onMore={canManageTemplates && canAdministerTasks ? (task, person) => setMore({ task, person }) : undefined}
              onEdit={canManageTemplates && canAdministerTasks ? (task) => { if (task.task_id) setManagedTaskId(task.task_id); else void openEdit({ id: task.item_id }); } : undefined}
              reloadKey={reviewReload}
            /></Suspense>
          ) : tab === "review" ? (
            <ReviewTab filters={requestFilters} onOpenRecurringTasks={openRecurringTasks} reloadKey={reviewReload} />
          ) : snapshot?.tab === tab ? (
            snapshot.tab === "overview" ? (
              <OverviewTab
                evidence={snapshot.evidence}
                onOpenEvidence={() => { setView("awaiting_evidence"); setKind("all"); setPage(1); selectTab("tasks"); }}
                onOpenRecords={canSeeRecords ? (selector, title, expected) => setRecords({ filter: recordsFilter(requestFilters, pinnedBranch), selector, title, expected }) : undefined}
                onOpenTab={selectTab}
                onSelectUser={setReportPerson}
                progress={snapshot.progress}
              />
            ) : snapshot.tab === "people" ? (
              <PeopleTab onSelectUser={setReportPerson} progress={snapshot.progress} />
            ) : (
              <TasksTab
                selection={canAdministerTasks ? { ids: selectedTaskIds, onChange: setSelectedTaskIds } : undefined}
                onBulkDelete={canAdministerTasks && canDeleteTasks ? (selected) => setBulkDelete({ filter: evidenceFilter(requestFilters, view, 1, 100, kind), selected, scopeLabel: filters.user_profile_id ? (users.find((user) => user.id === filters.user_profile_id)?.employee_name ?? "Selected employee") : "All employees matching these filters" }) : undefined}
                onReassign={canAdministerTasks ? (selected) => setReassign({ selectedIds: selected, fromUserId: filters.user_profile_id }) : undefined}
                onManage={canAdministerTasks ? setManagedTaskId : undefined}
                onDelete={canAdministerTasks && canDeleteTasks ? setDeletingRow : undefined}
                evidence={snapshot.evidence}
                onPage={setPage}
                onPageSize={(size) => { setPageSize(size); setPage(1); }}
                onView={(next) => { setView(next); setPage(1); setDutiesSelected(false); }}
                anytime={canManageTemplates ? {
                  selected: showDuties,
                  count: showDuties || templates.length ? dutyRows.length : null,
                  onSelect: () => setDutiesSelected(true),
                  content: (
                    <div className="space-y-3">
                      <TemplatesTab
                        busyId={busyId}
                        onDelete={canDeleteTasks ? remove : undefined}
                        onEdit={(row) => void openEdit(row)}
                        onSchedule={openSchedule}
                        onToggle={toggle}
                        onAssignNow={assignNow}
                        onRunNow={runNow}
                        rows={dutyRows}
                        emptyText="No anytime duties match these filters."
                      />
                    </div>
                  ),
                } : undefined}
                kind={kind}
                onKind={(next) => { setKind(next); setPage(1); }}
                page={page}
                pageSize={pageSize}
                view={view}
              />
            )
          ) : null}
      </div>

      {reportPerson && profile ? <Suspense fallback={null}><PersonReportSheet
        actions={(period) => <Button onClick={() => { const id = reportPerson.user_profile_id; setReportPerson(null); changeFilters({ ...filters, ...reportPeriodFilters(period, filters), user_profile_id: id }); setKind("all"); setView("all"); selectTab("tasks"); }} variant="secondary">Show their tasks in Task Control</Button>}
        cohort={reportCohort(requestFilters, pinnedBranch)}
        onClose={() => setReportPerson(null)}
        onNavigate={goTo}
        person={{ id: reportPerson.user_profile_id, name: reportPerson.employee_name, subtitle: [reportPerson.department_name, reportPerson.branch_name].filter(Boolean).join(" · ") || null }}
        selfId={profile.id}
      /></Suspense> : null}
      {records ? <Suspense fallback={null}><RecordsDrawer onClose={() => setRecords(null)} selection={records} /></Suspense> : null}
      {importedCleanupOpen && canResetCompanyTasks ? <ImportedTaskCleanupDialog options={options} users={users}
        onClose={() => setImportedCleanupOpen(false)} onDeleted={async () => {
          setSelectedTaskIds([]);
          if (page === 1) await refresh();
          else { setPage(1); await loadTemplates(); }
        }} /> : null}
      {companyResetOpen && canResetCompanyTasks ? <CompanyTaskResetDialog onClose={() => setCompanyResetOpen(false)} onDeleted={async () => {
        setSelectedTaskIds([]);
        if (page === 1) await refresh();
        else { setPage(1); await loadTemplates(); }
      }} /> : null}
      {statisticsResetOpen && canResetCompanyTasks ? <TaskStatisticsResetDialog onClose={() => setStatisticsResetOpen(false)} onReset={async () => {
        setSelectedTaskIds([]);
        if (page === 1) await refresh();
        else { setPage(1); await loadTemplates(); }
      }} /> : null}

      {bulkDelete && canAdministerTasks ? <BulkDeleteDialog request={bulkDelete} onClose={() => setBulkDelete(null)}
        onOpenCompanyReset={canResetCompanyTasks && bulkDelete.selected === null && bulkDelete.filter.kind !== "fms" ? () => {
          setBulkDelete(null);
          setCompanyResetOpen(true);
        } : undefined}
        onFinished={async (result) => {
          setSelectedTaskIds(result.failed.filter((row) => row.kind !== "template").map((row) => row.id));
          if (page === 1) await refresh();
          else { setPage(1); await loadTemplates(); }
        }} /> : null}

      {reassign && canAdministerTasks ? <ReassignDialog branchNames={reassignNames.branches} departmentNames={reassignNames.departments} request={reassign}
        onClose={() => {
          setReassign(null);
          const params = new URLSearchParams(window.location.search);
          if (params.has("reassign")) { params.delete("reassign"); replaceUrl(`${window.location.pathname}?${params}`); }
        }}
        onFinished={async () => { setSelectedTaskIds([]); if (page === 1) await refresh(); else { setPage(1); await loadTemplates(); } }} /> : null}

      {assigning && references && profile ? <Suspense fallback={null}><TaskComposer data={references} onClose={() => setAssigning(null)} onCreated={() => { setAssigning(null); void refresh(); }} onSave={createDelegationTask}
        onSaveSchedule={createScheduledTask} onUploadAttachment={(taskId, file) => uploadTaskAttachment(profile.tenant_id, taskId, file)} presetAssigneeId={assigning.person.id} presetKind={assigning.kind} profile={profile} /></Suspense> : null}
      {editing !== undefined && references ? (
        <Modal onClose={() => setEditing(undefined)} title={editing ? "Edit task" : "Add new task"} wide>
          <TaskTemplateForm data={references} initialAssigneeId={filters.user_profile_id} onCancel={() => setEditing(undefined)} onSave={save} template={editing} />
        </Modal>
      ) : null}

      {deletingRow && canAdministerTasks ? (() => {
        const kind = taskWorkKind(deletingRow);
        const done = async () => { setDeletingRow(null); if (page === 1) await refresh(); else { setPage(1); await loadTemplates(); } };
        return kind === "fms_step" || kind === "fms_start"
          ? kind === "fms_step"
            ? <FmsWorkDeleteDialog row={deletingRow} onClose={() => setDeletingRow(null)} onDone={done} />
            : <FmsWorkCancelDialog kind="fms_start" row={deletingRow} onClose={() => setDeletingRow(null)} onDone={done} />
          : <Modal title="Delete task" onClose={() => setDeletingRow(null)}><TaskManagement canDelete={canDeleteTasks} initialMode="delete" taskId={deletingRow.task_id} onChanged={done} /></Modal>;
      })() : null}

      {managedTaskId && canAdministerTasks ? <Modal title="Manage assigned task" onClose={() => setManagedTaskId(null)}>
        <TaskManagement canDelete={canDeleteTasks} taskId={managedTaskId} onChanged={async () => { setManagedTaskId(null); if (page === 1) await refresh(); else { setPage(1); await loadTemplates(); } }} />
      </Modal> : null}

      {bulkFor ? <Modal onClose={() => { setBulkFor(null); void refresh(); }} title={`Bulk upload for ${bulkFor.name}`} tone="light" wide><Suspense fallback={<LoadingPanels count={2} />}><TaskBulkImportPage person={bulkFor} /></Suspense></Modal> : null}
      {more ? <TaskOptions canDelete={canDeleteTasks} more={more} onClose={() => setMore(null)} onChoose={(choice, row) => {
        setMore(null);
        if (choice === "edit") void openEdit(row); else ({ start: openSchedule, toggle, assign: assignNow, run: runNow, delete: remove })[choice](row);
      }} /> : null}

      {scheduling ? (
        <Modal onClose={() => setScheduling(null)} title="Start date">
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm text-task-text-muted">
              <CalendarDays className="size-4 text-gold-secondary" />
              {[scheduling.assignee_name, scheduling.title].filter(Boolean).join(" · ")}
            </p>
            <Field label="Task start date">
              <input className="task-field" onChange={(event) => setScheduleDate(event.target.value)} type="date" value={scheduleDate} />
            </Field>
            <Notice tone="task">
              Recurring schedules continue automatically from this date until the template is deactivated.
            </Notice>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setScheduling(null)} variant="secondary">Cancel</Button>
              <Button onClick={() => void saveSchedule()}>Save schedule</Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {busyId ? <p className="sr-only" role="status">Working…</p> : null}
    </section>
  );
}

type TaskChoice = "edit" | "start" | "toggle" | "assign" | "run" | "delete";
/** What can be done with one repeating task or duty of a person. */
function TaskOptions({ canDelete, more: { task, person }, onChoose, onClose }: Readonly<{ canDelete: boolean; more: Readonly<{ task: AssignedTask | OffTask; person: AssignmentPerson }>; onChoose: (choice: TaskChoice, row: ScheduleRow) => void; onClose: () => void }>) {
  const off = "is_active" in task;
  const duty = task.schedule_kind === "as_required";
  const active = off ? task.is_active : true;
  const row: ScheduleRow = { id: task.item_id, title: task.title, assignee_name: person.name, starts_on: task.starts_on, is_active: active };
  const choices: readonly (readonly [TaskChoice, string])[] = [
    ["edit", "Edit task"],
    ...(duty ? [["assign", "Assign now"] as const] : [["start", "Start date"] as const, ...(off ? [] : [["run", "Run now"] as const]), ...(off && !active && !task.starts_on ? [] : [["toggle", active ? "Switch off" : "Switch on"] as const])]),
    ...(canDelete ? [["delete", "Delete"] as const] : []),
  ];
  return <Modal onClose={onClose} title={task.title} tone="light"><p className="mb-3 text-sm text-task-text-muted">{person.name}</p>
    <div className="grid gap-2 sm:grid-cols-2">{choices.map(([choice, label]) => <Button key={choice} onClick={() => onChoose(choice, row)} variant={choice === "delete" ? "danger" : "secondary"}>{label}</Button>)}</div></Modal>;
}
