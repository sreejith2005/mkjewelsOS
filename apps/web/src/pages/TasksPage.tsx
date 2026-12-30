import { PageTitle, useClassicFrame, useSectionTabs } from "@/components/shell/sectionChrome";
import { syncGoogleCalendars } from "@jewelos/data/calendar/google";
import { verifyRecurringTask } from "@/features/recurringTodo/api";
import { readTaskViewState, saveTaskViewState } from "@/features/tasks/taskViewState";
import { rememberFmsBoardReturn } from "@/features/tasks/fms/boardReturn";
import { anytimeTaskIds, defaultTaskSearch, taskSearchActive, TASK_SUBSECTION_LABELS, type TaskSearchFilters, type TaskDateScope } from "@jewelos/core";
import { isInterruptedRead } from "@jewelos/api-client/readRetry";
import { TaskSearchControls } from "@/features/tasks/TaskSearchControls";
import { FmsTaskWorkspace } from "@/features/tasks/fms/FmsTaskWorkspace";
import { LaterFmsWork } from "@/features/tasks/fms/LaterFmsWork";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Kanban, List, ListChecks, Plus, RefreshCw, ShieldCheck, Upload, UserRoundPlus } from "@/components/icons";
import { defaultSupervisedWorkFilter } from "@jewelos/core/processCoordinators";
import { fetchSupervisedWork } from "@jewelos/data/tasks/supervisedWork";
import { TASK_IN_LOOP_PATH, canReviewTask, deriveTaskMutationCapability, hasPermission, isStaleSaveError, type SingleItemCompletion, type TaskFeedStatusFilter } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import { Button, Modal, Notice } from "@/components/ui";
import {
  completeSingleChecklistTask,
  createDelegationTask,
  loadTaskPage,
  loadTaskSearchPage,
  loadTaskTabCounts,
  ensureMyRecurringTasks,
  loadTaskFeed,
  loadTaskAuthoringReferenceData,
  loadTaskFeedReferenceData,
  reviseTask,
  updateTask,
  uploadAndCompleteTask,
  uploadTaskAttachment,
  type TaskBundle,
  type TaskReferenceData,
  type TaskTypeFilter,
} from "@/features/tasks/api";
import { TaskRequiredForm } from "@/features/tasks/TaskRequiredForm";
import { TaskAdminControls } from "@/features/tasks/TaskAdminControls";
import { TASK_PAGE_SIZE, type TaskPageCounts, type TaskWorkspaceView } from "@jewelos/core";
import { TaskCard, type TaskCardAction } from "@/features/tasks/TaskCard";
import { TaskComposer } from "@/features/tasks/TaskComposer";
import { Pills } from "@/components/kit";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { taskTabPath, taskTabs } from "@/features/tasks/taskTabs";
import { TaskFilterBar } from "@/features/tasks/TaskFilterBar";
import { AnytimeTag, OnDemandDutiesPanel } from "@/features/tasks/OnDemandDutiesPanel";
import type { OnDemandDuty } from "@jewelos/core";
import { prepareRecurringTasksThenLoad } from "@/features/tasks/taskRefresh";
import { shouldShowTaskLoading } from "@/features/tasks/taskLoading";
import { loadFormDynamicOptions, loadTaskForms, type FormBundle } from "@/features/forms/api";
import type { DynamicOptions } from "@/features/forms/FormRenderer";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { fmsAssignedWorkPath, parseTaskListLink, taskListPath } from "@jewelos/core";
import { loadFmsTaskDeepLink } from "@/features/tasks/api";
import { createScheduledTask } from "@/features/recurringTodo/api";
import { cn } from "@/lib/utils";
import { FLOATING_BUTTON_CLASSES, FLOATING_HIDDEN_CLASSES, FLOATING_LEVEL_CLASSES, useFloatingAutoHide } from "@/features/tasks/GlobalVoiceTaskButton";
import { pushPage, useBackTab } from "@/lib/backStack";
import { useFeatureOpen } from "@/lib/features";

const TASK_LIST_STEPS: readonly (TaskWorkspaceView | "supervising")[] = ["mine", "delegated", "inLoop", "fms", "all", "supervising"];

const TASK_TOPICS = ["tasks", "forms", "fms", "organization"] as const;
const SupervisingPanel = lazyPage("tasks-supervising", () => import("@/features/tasks/supervising/SupervisingPanel").then((m) => ({ default: m.SupervisingPanel })));
const TaskBoard = lazyPage("tasks-board", () => import("@/features/tasks/TaskBoard").then((m) => ({ default: m.TaskBoard })));
const TaskWeekStrip = lazyPage("tasks-week", () => import("@/features/tasks/TaskWeek").then((m) => ({ default: m.TaskWeekStrip })));
const AssignedTaskList = lazyPage("assigned-task-list", () => import("@/features/tasks/AssignedTaskList").then((m) => ({ default: m.AssignedTaskList })));
const LAYOUT_KEY = "jewelos.tasks-layout";
const readLayout = (): "board" | "list" => { try { return window.localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "board"; } catch { return "board"; } };
const SCOPES: readonly Readonly<{ value: TaskDateScope; label: string }>[] = [{ value: "today", label: "Today" }, { value: "overall", label: "Overall" }, { value: "overdue", label: "Overdue" }];
const TYPES: readonly Readonly<{ value: TaskTypeFilter; label: string }>[] = [{ value: "all", label: "All types" }, { value: "repeating", label: "Recurring" }, { value: "one_time", label: "One-time" }, { value: "as_needed", label: "As needed" }];
const SUPERVISING_SEARCH = "?view=supervising";

export function TasksPage({ path = "/tasks" }: Readonly<{ path?: string }>) {
  const { access, profile } = useAuth();
  const floatingAway = useFloatingAutoHide();
  // A link (Home, notifications, a report) may name the tab, range and status; it wins over the remembered view.
  const link = parseTaskListLink(window.location.search);
  const [restored] = useState(() => { const saved = readTaskViewState(profile?.id); return saved && !link.view && !link.scope && !link.status ? saved : null; });
  const selectedTaskId=new URLSearchParams(window.location.search).get("task_id");
  const focusedTaskId=selectedTaskId&&/^[0-9a-f-]{36}$/i.test(selectedTaskId)?selectedTaskId:null;
  const [workspaceView, setWorkspaceView] = useState<TaskWorkspaceView>(() => link.view ?? restored?.view ?? (path === TASK_IN_LOOP_PATH ? "inLoop" : "mine"));
  const [selectedCalendarScope, setCalendarScope] = useState<TaskDateScope | null>(link.scope ?? restored?.calendarScope ?? null);
  // Tasks opens on Today for everyone (owner, 2026-12-24): due today, still open from earlier days, and finished
  // today. A link that names a range, or one FMS workflow, wins; so does a view restored on the way back.
  const [linkedWorkflow] = useState(() => new URLSearchParams(window.location.search).has("workflow"));
  const calendarScope: TaskDateScope = selectedCalendarScope ?? (linkedWorkflow ? "overall" : "today");
  const [filters, setFilters] = useState<TaskSearchFilters>(() => restored?.filters ?? defaultTaskSearch());
  const [query, setQuery] = useState(restored?.filters.query.trim() ?? "");
  const [sections, setSections] = useState<Record<string, TaskWorkspaceView>>({});
  useEffect(() => { const timer = window.setTimeout(() => { if (filters.query.trim() !== query) { setQuery(filters.query.trim()); setOffset(0); } }, 250); return () => window.clearTimeout(timer); }, [filters.query, query]);
  const effectiveFilters = useMemo(() => ({ ...filters, query, scope: calendarScope }), [calendarScope, query, filters.kind, filters.status, filters.priority, filters.from, filters.to, filters.subsection, filters.requirement, filters.sort]);
  const exploring = taskSearchActive(effectiveFilters) && !focusedTaskId;
  const searchIdentity = JSON.stringify(effectiveFilters);
  const changeSearch = (next: TaskSearchFilters) => { setFilters(next); if (next.query === filters.query || !next.query.trim()) setOffset(0); if (!next.query.trim()) setQuery(""); };
  const [focusedTasks,setFocusedTasks]=useState<TaskBundle[]>([]);
  const [statusFilter, setStatusFilter] = useState<TaskFeedStatusFilter>(link.status ?? restored?.status ?? "pending");
  // One kind of work alone (owner 2026-12-30), in My tasks and All tasks; the other lists hold one kind already.
  const [chosenType, setType] = useState<TaskTypeFilter>(restored?.type ?? "all");
  const [listOpen, setListOpen] = useState(false);
  // Following another link while Tasks is open moves to the tab, range and status it names.
  const linkKey = `${link.view ?? ""}|${link.scope ?? ""}|${link.status ?? ""}|${link.taskId ?? ""}`;
  useEffect(() => {
    if (link.view) setWorkspaceView(link.view);
    if (link.scope) setCalendarScope(link.scope);
    if (link.status) setStatusFilter(link.status);
    if (link.view || link.scope || link.status) setOffset(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkKey is the link's identity.
  }, [linkKey]);
  const [pageTasks, setPageTasks] = useState<TaskBundle[]>([]);
  const [serverCounts, setServerCounts] = useState<TaskPageCounts>({ pending: 0, overdue: 0, completed: 0, open: 0 });
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(restored?.offset ?? 0);
  const [tabCounts, setTabCounts] = useState<Partial<Record<TaskWorkspaceView, number>>>({});
  const [loadedTabCountsIdentity, setLoadedTabCountsIdentity] = useState("");
  const [loadedIdentity, setLoadedIdentity] = useState("");
  const [categoryOptions, setCategoryOptions] = useState<{ actor: string; categories: TaskReferenceData["categories"] }>();
  const [references, setReferences] = useState<TaskReferenceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; interrupted?: boolean } | null>(null);
  const [countsError, setCountsError] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [formBundles, setFormBundles] = useState<FormBundle[]>([]);
  const [formDynamicOptions, setFormDynamicOptions] = useState<DynamicOptions>({ users: [], branches: [], departments: [], masters: [] });
  const [formTarget, setFormTarget] = useState<TaskBundle | null>(null);
  const refreshGeneration = useRef(0);
  const [dutiesVersion, setDutiesVersion] = useState(0);
  const [duties, setDuties] = useState<readonly OnDemandDuty[]>([]);
  const hasCompletedInitialLoad = useRef(false);
  const canManage = access ? hasPermission(access, "tasks.manage_team") : false;
  const canCreateTasks = Boolean(profile);
  const hasAdminTaskView = access ? hasPermission(access, "tasks.view_all") : false;
  // Supervising (migration 0500): work a Process Coordinator supervises, apart from their own.
  // The tab shows for viewers of all supervision, or once a deferred check finds the person
  // coordinates work, so it never delays the task list. Presentation only: the server scopes it.
  const canSeeAllSupervision = access ? hasPermission(access, "supervision.view_all") : false;
  const [supervising, setSupervising] = useState(() => window.location.search === SUPERVISING_SEARCH);
  const [supervisingProbe, setSupervisingProbe] = useState<{ actor: string; coordinator: boolean; open: number } | null>(null);
  useEffect(() => {
    if (!profile) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchSupervisedWork(defaultSupervisedWorkFilter(), { offset: 0, limit: 1 }, controller.signal)
        .then((page) => setSupervisingProbe({ actor: profile.id, coordinator: page.isCoordinator, open: page.counts.open }))
        .catch(() => undefined);
    }, 1500);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [profile?.id]);
  const probe = supervisingProbe?.actor === profile?.id ? supervisingProbe : null;
  // Developer Mode's parts (0608): a Tasks tab switched off leaves the row and gives way to the first open one.
  const featureOpen = useFeatureOpen();
  const showSupervising = (canSeeAllSupervision || Boolean(probe?.coordinator) || supervising) && featureOpen("checklist_tasks.supervising");
  // The database resolves this key; the flag only decides whether the control is offered.
  const canUseVoice = access ? hasPermission(access, "tasks.voice_assign") : false;
  // The server re-checks both permissions and every doer's store on save.

  // Classic on a computer shows the list as a board unless the person prefers the list (remembered on this device).
  const classic = useClassicFrame();
  const roomForBoard = useMediaQuery("(min-width: 1180px)");
  const phone = useMediaQuery("(max-width: 767px)");
  const [layout, setLayout] = useState(readLayout);
  const chooseLayout = (next: "board" | "list") => { setLayout(next); try { window.localStorage.setItem(LAYOUT_KEY, next); } catch { /* optional convenience */ } };
  const boardable = classic && roomForBoard && !focusedTaskId && !supervising && !exploring && workspaceView !== "fms" && !link.status;
  const board = boardable && layout === "board";

  const typed = !focusedTaskId && !supervising && !exploring && (workspaceView === "mine" || workspaceView === "all");
  const type: TaskTypeFilter = typed ? chosenType : "all";
  const tabCountsIdentity = `${profile?.id}|${calendarScope}|${statusFilter}|${exploring ? searchIdentity : "board"}|${canManage}|${hasAdminTaskView}`;
  const pageIdentity = `${calendarScope}|${profile?.id}|${workspaceView}|${statusFilter}|${offset}|${focusedTaskId}|${searchIdentity}|${type}`;

  const categoryActor = `${profile?.tenant_id}|${profile?.id}`;
  const backgroundCounts = loadedTabCountsIdentity === tabCountsIdentity ? tabCounts : {};
  // A tab's number is all its work, whichever kind is shown.
  const visibleTabCounts = !focusedTaskId && !exploring && workspaceView !== "fms" && type === "all" && loadedIdentity === pageIdentity
    ? { ...backgroundCounts, [workspaceView]: total }
    : backgroundCounts;

  const refresh = useCallback(async () => {
    if (!profile) return;
    const generation = ++refreshGeneration.current;
    setDutiesVersion((version) => version + 1);
    setLoading(true);
    setError(null);
    const isCurrent = () => generation === refreshGeneration.current;
    let countsGeneration = 0;
    const refreshTabCounts = async (selectedView?: TaskWorkspaceView) => {
      if (!isCurrent()) return;
      const request = ++countsGeneration;
      const tabs = await (exploring
        ? loadTaskTabCounts(hasAdminTaskView, calendarScope, statusFilter, effectiveFilters)
        : loadTaskTabCounts(hasAdminTaskView, calendarScope, statusFilter, undefined, {
          dateScope: calendarScope,
          scope: canManage || hasAdminTaskView ? "all" : "mine",
        }, selectedView)).catch(() => null);
      if (!isCurrent() || request !== countsGeneration) return;
      if (tabs) {
        setCountsError(false);
        setTabCounts(tabs);
        setLoadedTabCountsIdentity(tabCountsIdentity);
      } else if (exploring || workspaceView !== "fms") {
        setCountsError(true);
      }
    };
    const loadCategories = async () => {
      const { categories } = await loadTaskFeedReferenceData().catch(() => ({ categories: [] }));
      if (isCurrent()) setCategoryOptions({ actor: categoryActor, categories });
    };
    const applyPage = (page: Awaited<ReturnType<typeof loadTaskPage>>) => {
      if (!isCurrent()) return false;
      if (offset > 0 && offset >= page.total) {
        setOffset(Math.max(0, Math.floor((page.total - 1) / TASK_PAGE_SIZE) * TASK_PAGE_SIZE));
        return false;
      }
      setPageTasks(page.tasks);
      setServerCounts(page.counts);
      setTotal(page.total);
      setLoadedIdentity(pageIdentity);
      return true;
    };
    try {
      if (supervising && !focusedTaskId) return;
      if (focusedTaskId) {
        const pendingTask = loadTaskFeed(profile.id, "", "", { tenantId: profile.tenant_id, recordId: focusedTaskId });
        void loadCategories();
        const rows = await pendingTask;
        if (isCurrent()) { setFocusedTasks(rows); setLoadedIdentity(pageIdentity); }
        return;
      }
      if (workspaceView === "fms" && !exploring) {
        void refreshTabCounts();
        return;
      }
      if (board) {
        // The board reads its own columns; the badges and category names are still needed.
        await ensureMyRecurringTasks().catch(() => undefined);
        void loadCategories();
        void refreshTabCounts();
        return;
      }
      if (exploring) {
        const pendingPage = loadTaskSearchPage(profile.id, profile.tenant_id, effectiveFilters, offset);
        void loadCategories();
        const result = await pendingPage;
        if (applyPage(result)) {
          setSections(result.sections);
          void refreshTabCounts();
        }
        return;
      }
      const loadPage = () => loadTaskPage(profile.id, profile.tenant_id, workspaceView, statusFilter, offset, calendarScope, ...(type === "all" ? [] : [type]));
      const countedView = type === "all" ? workspaceView : undefined;
      const pendingPage = prepareRecurringTasksThenLoad(ensureMyRecurringTasks, loadPage, (nextPage) => {
        if (applyPage(nextPage)) void refreshTabCounts(countedView);
      }, isCurrent);
      void loadCategories();
      const page = await pendingPage;
      // The active page already includes its total. Read the other badges
      // after the cards so their queries cannot hold up the selected view.
      if (applyPage(page)) void refreshTabCounts(countedView);
    } catch (caught) {
      if (generation === refreshGeneration.current) {
        setError({ message: caught instanceof Error ? caught.message : "Unable to load tasks", interrupted: isInterruptedRead(caught) });
      }
    } finally {
      if (generation === refreshGeneration.current) {
        hasCompletedInitialLoad.current = true;
        setLoading(false);
      }
    }
  }, [profile, focusedTaskId, workspaceView, statusFilter, offset, pageIdentity, hasAdminTaskView, exploring, effectiveFilters, selectedCalendarScope, canManage, tabCountsIdentity, calendarScope, categoryActor, supervising, board, type]);

  useEffect(() => { hasCompletedInitialLoad.current = false; setTabCounts({}); setCountsError(false); if (!restored || restored.actorId !== profile?.id) { setFilters(defaultTaskSearch()); setQuery(""); setOffset(0); } setSections({}); }, [profile?.id]);
  const previousPath = useRef(path);
  useEffect(() => {
    if (path === TASK_IN_LOOP_PATH && (!restored || previousPath.current !== path)) setWorkspaceView("inLoop");
    previousPath.current = path;
  }, [path, restored]);
  useEffect(() => { void refresh(); return () => { refreshGeneration.current++; }; }, [refresh]);
  // Debounced, coalesced reload: used after a checklist tick so a run of quick taps
  // causes one quiet reload instead of one full reload per tap.
  const requestRefresh = useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: TASK_TOPICS, refresh });

  const openComposer = useCallback(async () => {
    try { setError(null); setReferences(await loadTaskAuthoringReferenceData()); setComposerOpen(true); }
    catch (caught) { setError({ message: caught instanceof Error ? caught.message : "Unable to load task authoring options" }); }
  }, []);

  const categories = categoryOptions?.actor === categoryActor ? categoryOptions.categories : undefined;
  const categoryNames = useMemo(() => new Map(categories?.map((category) => [category.id, category.label])), [categories]);
  const counts = loadedIdentity === pageIdentity ? serverCounts : null;
  const scopedTasks = focusedTaskId ? focusedTasks : pageTasks;
  const keepLoadedTasks = Boolean(error?.interrupted && loadedIdentity === pageIdentity);
  const errorPanel = error ? (
    <div className="mb-3 flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger/10 p-4">
      <Notice tone="danger">{keepLoadedTasks ? "Tasks could not refresh. Showing the last loaded list." : error.message}</Notice>
      <Button className="self-start border-task-border bg-task-bg text-task-text hover:bg-task-muted" onClick={() => void refresh()} variant="secondary"><RefreshCw />Retry</Button>
    </div>
  ) : null;
  const showDuties = !focusedTaskId && !supervising && !exploring && workspaceView === "mine" && statusFilter === "pending" && (type === "all" || type === "as_needed");
  // As needed alone: the duties below are the list, so nothing started yet is no empty state.
  const dutiesOnly = showDuties && type === "as_needed" && duties.length > 0;
  // Today's anytime tasks are in the list (last, 0629); tag them so anyone sees they are needed only if needed today.
  const anytimeIds = useMemo(() => showDuties ? anytimeTaskIds(duties) : new Set<string>(), [duties, showDuties]);
  // Duties not started yet come after the whole list: on its last page.
  const lastTaskPage = offset + TASK_PAGE_SIZE >= total;
  // Once the person changes the tab, range or status themselves, the address no longer names one.
  const clearLinkParams = () => {
    const params = new URLSearchParams(window.location.search);
    if (!["view", "scope", "status"].some((key) => params.has(key)) || params.has("task_id")) return;
    window.history.replaceState(window.history.state, "", window.location.pathname);
  };
  const changeView = (view: TaskWorkspaceView) => {
    if (supervising) { setSupervising(false); if (window.location.search === SUPERVISING_SEARCH) window.history.replaceState(window.history.state, "", window.location.pathname); }
    if (view !== "fms") clearLinkParams();
    // A search drilldown must keep the date scope that produced its counts.
    if (exploring) { setCalendarScope(calendarScope); setFilters(previous => ({ ...previous, subsection: view })); }
    setWorkspaceView(view); setOffset(0);
  };
  const openSupervising = () => { setSupervising(true); window.history.replaceState(window.history.state, "", `${window.location.pathname}${SUPERVISING_SEARCH}`); };
  // Each list switch is one step: Back shows the previous list (lib/backStack).
  const selectView = useBackTab<TaskWorkspaceView | "supervising">("tasks", supervising ? "supervising" : workspaceView,
    (next) => { if (next === "supervising") openSupervising(); else changeView(next); }, TASK_LIST_STEPS);
  const changeStatus = (status: TaskFeedStatusFilter) => { clearLinkParams(); setStatusFilter(status); setOffset(0); };
  const emptyState = exploring ? { title: "No matching tasks", detail: "Try a different search or clear the filters." }
    : focusedTaskId ? { title: "Task not available", detail: "This task is finished, removed, or not visible to your account." }
    : statusFilter === "overdue" ? { title: "Nothing overdue", detail: "None of the tasks in this list are late." }
    : statusFilter === "completed" ? { title: "No completed tasks yet", detail: "Tasks finished in this list appear here." }
    : statusFilter === "pending" && counts?.overdue ? { title: counts.overdue === 1 ? "1 task is overdue" : `${counts.overdue} tasks are overdue`, detail: "Nothing else is waiting in this list.", overdue: true }
    : { title: "You're all caught up", detail: "There is no pending work in this list. New tasks appear here as soon as they are assigned." };

  const navigateTo = (path: string) => {
    // Coming back from a task, a client or a form shows the list as it was left.
    if (profile) saveTaskViewState({ actorId: profile.id, view: workspaceView, calendarScope: selectedCalendarScope, status: statusFilter, offset, filters, type: chosenType });
    if (path.startsWith("/tasks/fms?")) {
      rememberFmsBoardReturn(`${window.location.pathname}${window.location.search}`, path);
    }
    pushPage(path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  const openTask = (taskId: string) => navigateTo(`/tasks?task_id=${encodeURIComponent(taskId)}`);

  const capabilityFor = (task: TaskBundle) => deriveTaskMutationCapability({ assigneeIds: task.assignees.map((assignee) => assignee.id), isWatcher: task.isWatchedByViewer, viewerId: profile?.id ?? "", viewerRole: profile?.user_role ?? "staff" });
  // What the server just confirmed shows on the card at once; the list, its counts and the badges follow by themselves.
  const confirmed = (taskId: string, change: Partial<TaskBundle>) => {
    const apply = (rows: TaskBundle[]) => rows.map((row) => row.id === taskId ? { ...row, ...change } : row);
    setPageTasks(apply); setFocusedTasks(apply);
    void refresh();
  };
  const finished = (task: TaskBundle): Partial<TaskBundle> => ({ status: "completed", checklists: task.checklists.map((item) => ({ ...item, is_completed: true })) });
  const handleAction = async (task: TaskBundle, action: TaskCardAction): Promise<SingleItemCompletion | void> => {
    if (action.kind === "open_client") { navigateTo(action.path); return; }
    if (!task.id || !profile) throw new Error("Task identifier is missing");
    const capability = capabilityFor(task);
    if (action.kind === "complete_item") {
      try {
        const answer = await completeSingleChecklistTask(task.id, action.checklistId);
        if (answer.outcome === "completed") confirmed(task.id, finished(task));
        else void refresh();
        return answer;
      } catch (caught) {
        if (isStaleSaveError(caught)) void refresh();
        throw caught;
      }
    }
    if (action.kind === "review") {
      if (!canReviewTask(task, profile.id)) throw new Error("You do not have permission to review this task");
      await verifyRecurringTask(task.id, action.decision, action.note);
      void refresh();
      return;
    }
    if (!capability.canMutate) throw new Error("You do not have permission to update this task");
    if (action.kind === "fill_form") {
      const [forms, dynamicOptions] = await Promise.all([
        loadTaskForms(task.form_template_id ? [task.form_template_id] : [], [task.id]), loadFormDynamicOptions(),
      ]);
      setFormBundles(forms.bundles); setFormDynamicOptions(dynamicOptions); setFormTarget(task); return;
    }
    if (action.kind === "fill_fms_form") {
      if (!task.form_template_id) throw new Error("The FMS stage has no pinned form");
      if (task.fms_work_source === "fms_starter" && task.fms_starter_assignment_id) {
        navigateTo(fmsAssignedWorkPath({ kind: "starter_form", starterAssignmentId: task.fms_starter_assignment_id, formTemplateId: task.form_template_id }));
      } else if (task.fms_instance_id && task.fms_instance_stage_id) {
        navigateTo(fmsAssignedWorkPath({ kind: "stage_form", instanceId: task.fms_instance_id, instanceStageId: task.fms_instance_stage_id, formTemplateId: task.form_template_id }));
      } else {
        const legacy = await loadFmsTaskDeepLink(task.id, task.form_template_id);
        navigateTo(fmsAssignedWorkPath({ kind: "stage_form", ...legacy }));
      }
      return;
    }
    if (action.kind === "open_fms_stage") {
      if (!task.fms_instance_id) throw new Error("This FMS task has no runtime instance");
      navigateTo(fmsAssignedWorkPath({ kind: "stage", instanceId: task.fms_instance_id, instanceStageId: task.fms_instance_stage_id ?? null }));
      return;
    }
    if (action.kind === "upload") { await uploadTaskAttachment(profile.tenant_id, task.id, action.file); confirmed(task.id, { hasAttachment: true }); }
    else if (action.kind === "upload_and_complete") {
      await uploadAndCompleteTask(profile.tenant_id, task.id, action.file);
      confirmed(task.id, { ...finished(task), hasAttachment: true });
    }
    else if (action.kind === "revise") { await reviseTask(task.id, action.datetime, action.reason); confirmed(task.id, { revised_datetime: action.datetime }); }
    else if (action.kind === "checklist") {
      await updateTask(task.id, "checklist", { checklistId: action.checklistId, completed: action.completed });
      requestRefresh();
      return;
    }
    else if (action.kind === "complete") { await updateTask(task.id, "complete"); confirmed(task.id, finished(task)); }
  };

  const selectTab = (target: Parameters<Parameters<typeof taskTabs>[0]["onSelect"]>[0]) => {
    if ("path" in target) navigateTo(target.path);
    else if (target.tab === "calendar") navigateTo(taskTabPath("calendar"));
    else if (target.tab === "supervising") { if (focusedTaskId) navigateTo(taskTabPath("supervising")); else selectView("supervising"); }
    else if (focusedTaskId) navigateTo(taskListPath({ view: target.tab }));
    else selectView(target.tab);
  };
  useSectionTabs(taskTabs({ open: featureOpen, all: hasAdminTaskView, assigningLeft: canManage && hasAdminTaskView, importTasks: canManage, supervising: showSupervising, supervisingCount: probe?.open, counts: visibleTabCounts, selected: supervising ? "supervising" : focusedTaskId ? null : workspaceView, onSelect: selectTab }));
  const firstOpenView = (["mine", "delegated", "inLoop", "fms", "all"] as const).find((view) => featureOpen(`checklist_tasks.${view}`) && (view !== "all" || hasAdminTaskView));
  const viewClosed = !featureOpen(`checklist_tasks.${workspaceView}`);
  const supervisingClosed = supervising && !featureOpen("checklist_tasks.supervising");
  useEffect(() => {
    if (supervisingClosed) setSupervising(false);
    if (viewClosed && firstOpenView) setWorkspaceView(firstOpenView);
  }, [firstOpenView, supervisingClosed, viewClosed]);
  const chooseScope = (scope: TaskDateScope) => { clearLinkParams(); setCalendarScope(scope); setStatusFilter(scope === "overdue" ? "overdue" : "pending"); setOffset(0); setTabCounts({}); };
  const taskCard = (task: TaskBundle, open = false) => profile ? <TaskCard capability={capabilityFor(task)} categoryLabel={task.category_id && categories ? categoryNames.get(task.category_id) ?? "Uncategorized" : null} initiallyOpen={open} key={task.id} management={hasAdminTaskView && task.task_type !== "fms" ? <TaskAdminControls canDelete={access ? hasPermission(access, "tasks.delete") : false} task={task} onChanged={refresh} /> : undefined} onAction={(action) => handleAction(task, action)} task={task} viewerId={profile.id} /> : null;
  const searching = !focusedTaskId && !supervising && (workspaceView !== "fms" || exploring);
  const chooseType = (next: TaskTypeFilter) => { setType(next); setOffset(0); };
  const typeSelect = typed ? <label className="min-w-0 max-md:flex-1"><span className="sr-only">Type of task</span><select className="min-h-11 w-full min-w-0 rounded-full bg-tint-slate py-0 pl-3.5 pr-7 text-sm font-semibold text-tint-slate-ink" onChange={(event) => chooseType(event.target.value as TaskTypeFilter)} value={type}>{TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label> : null;
  // Everything given to the person, whatever the day: recurring, one-time and as needed.
  const listButton = profile && !focusedTaskId && workspaceView === "mine" ? <Button aria-label="My task list" className="shrink-0" onClick={() => setListOpen(true)} variant="secondary">{phone ? "Task list" : <><ListChecks size={18} />My task list</>}</Button> : null;
  const classicTools = focusedTaskId || supervising ? null : <div className="mb-3 space-y-3">
    {phone && workspaceView === "mine" && !exploring && profile ? <Suspense fallback={<div aria-hidden className="skeleton h-[4.5rem] rounded-[1.375rem]" />}><TaskWeekStrip onNavigate={navigateTo} profileId={profile.id} refreshKey={dutiesVersion} /></Suspense> : null}
    <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
      {boardable ? <div aria-label="Layout" className="flex shrink-0 rounded-[0.875rem] bg-task-bg p-1 ring-1 ring-inset ring-task-border" role="group">{([["board", "Board", Kanban], ["list", "List", List]] as const).map(([id, label, Icon]) => <button aria-pressed={layout === id} className={cn("inline-flex h-8 items-center gap-1.5 rounded-[0.625rem] px-3 text-[13px] font-semibold", layout === id ? "bg-tint-gold text-tint-gold-ink" : "text-task-text-muted hover:text-task-text")} key={id} onClick={() => chooseLayout(id)} type="button"><Icon size={17} />{label}</button>)}</div> : null}
      {phone ? null : <Pills label="Task date scope" onChange={chooseScope} options={SCOPES} value={calendarScope} />}
      {searching ? <div className="order-first w-full min-w-0 md:order-none md:ml-auto md:max-w-md md:flex-1"><TaskSearchControls canViewAll={hasAdminTaskView} inline onChange={changeSearch} value={filters} /></div> : null}
      {canCreateTasks ? <Button aria-label="Create task" className="hidden shrink-0 md:inline-flex" onClick={() => void openComposer()} variant="secondary"><Plus size={18} />Create task</Button> : null}
    </div>
    <div className="flex items-center gap-2 empty:hidden">
    {phone ? <label className="min-w-0 flex-1"><span className="sr-only">Task date scope</span><select className="min-h-11 w-full min-w-0 rounded-full bg-tint-slate py-0 pl-3.5 pr-7 text-sm font-semibold text-tint-slate-ink" onChange={(event) => chooseScope(event.target.value as TaskDateScope)} value={calendarScope}>{SCOPES.map((scope) => <option key={scope.value} value={scope.value}>{scope.label}</option>)}</select></label> : null}
    {phone ? <>{typeSelect}{listButton}</> : null}
    </div>
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
    {!exploring && workspaceView !== "fms" && !board ? <Pills className="min-w-0" label="Task filters" onChange={changeStatus} options={[{ value: "pending", label: "To do", count: counts?.pending }, { value: "overdue", label: "Overdue", count: counts?.overdue, dot: "bg-task-overdue" }, { value: "completed", label: "Done", count: counts?.completed, dot: "bg-success" }]} value={statusFilter} /> : null}
    {phone ? null : <>{typed ? <Pills className="min-w-0" label="Type of task" onChange={chooseType} options={TYPES} value={type} /> : null}{listButton ? <span className="ml-auto">{listButton}</span> : null}</>}
    </div>
  </div>;

  return (
    <section data-focus-page="tasks" data-focus-plain="" className={classic ? "pb-20 text-task-text md:pb-4" : "-m-4 min-h-[calc(100dvh-7.875rem)] bg-task-bg pb-24 text-task-text sm:-m-6 md:min-h-[calc(100vh-4rem)] md:pb-10"}>

      {classic ? <><PageTitle>Tasks</PageTitle>{classicTools}</> : <>
      {/* One toolbar: the title, the date scope and search share a row on wide screens. */}
      <div data-focus-plain="" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-task-border px-3 py-2.5 sm:px-5">
        <PageTitle>Tasks</PageTitle>
        {!focusedTaskId && !supervising ? <div className="order-3 flex w-full gap-1 rounded-xl bg-task-muted p-1 md:order-none md:w-auto" role="group" aria-label="Task date scope">{(["today", "overall", "overdue"] as const).map(scope => <button type="button" key={scope} aria-pressed={calendarScope === scope} title={scope === "today" ? "Due today in Asia/Kolkata, plus unfinished work from earlier days" : scope === "overall" ? "Includes future scheduled work" : "Unfinished work scheduled before today"} className={`min-h-10 flex-1 rounded-lg px-3 text-sm font-semibold capitalize transition-colors sm:flex-none sm:px-4 ${calendarScope === scope ? "bg-task-bg text-task-text shadow-sm ring-1 ring-task-accent/50" : "text-task-text-muted hover:text-task-text"}`} onClick={() => { clearLinkParams(); setCalendarScope(scope); setStatusFilter(scope === "overdue" ? "overdue" : "pending"); setOffset(0); setTabCounts({}); }}>{scope}</button>)}</div> : null}
        {typeSelect}{supervising ? null : listButton}
        {!focusedTaskId && !supervising && (workspaceView !== "fms" || exploring) ? <div className="order-2 ml-auto min-w-0 flex-1 basis-56 md:order-none md:max-w-xl"><TaskSearchControls canViewAll={hasAdminTaskView} inline onChange={changeSearch} value={filters} /></div> : null}
      </div>
      <div data-focus-segments="" className="no-scrollbar grid grid-cols-2 items-stretch gap-2 border-b border-task-border bg-task-bg px-3 pt-2 sm:flex sm:overflow-x-auto sm:px-5">
        {([
          ["mine", "My Tasks", visibleTabCounts.mine],
          ["delegated", "Delegated", visibleTabCounts.delegated],
          ["inLoop", "In Loop", visibleTabCounts.inLoop],
          ["fms", "FMS", visibleTabCounts.fms],
          ...(hasAdminTaskView ? [["all", "All Tasks", visibleTabCounts.all] as const] : []),
        ] as const).filter(([view]) => featureOpen(`checklist_tasks.${view}`)).map(([view, label, count]) => <button
          aria-pressed={!supervising && workspaceView === view}
          className={`relative min-h-11 shrink-0 px-3 pb-3 text-sm font-semibold ${!supervising && workspaceView === view ? "text-task-text after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-gold" : "text-task-text-muted"}`}
          key={view}
          onClick={() => { if (focusedTaskId) navigateTo(taskListPath({ view })); else selectView(view); }}
          type="button"
        >
          {label} {count !== undefined ? <span className="tabular-nums">({count})</span> : null}
        </button>)}
        {showSupervising ? <button
          aria-pressed={supervising}
          className={`relative inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 px-3 pb-3 text-sm font-semibold ${supervising ? "text-task-text after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-gold" : "text-task-text-muted"}`}
          onClick={openSupervising}
          type="button"
        ><ShieldCheck aria-hidden className="size-4" />Supervising {probe ? <span className="tabular-nums">({probe.open})</span> : null}</button> : null}
        {canManage ? <div className="ml-auto flex shrink-0 items-center gap-1 pb-2">
          {hasAdminTaskView ? <button aria-label="Assigning Left" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-task-text-muted transition hover:bg-task-muted" onClick={() => navigateTo("/tasks/assigning-left")} type="button"><UserRoundPlus className="size-5 shrink-0" /><span className="hidden sm:inline">Assigning Left</span></button> : null}
          <button aria-label="Bulk Import" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-task-text-muted transition hover:bg-task-muted" onClick={() => navigateTo("/tasks/import")} type="button"><Upload className="size-5 shrink-0" /><span className="hidden sm:inline">Bulk Import</span></button>
        </div> : null}
      </div></>}{exploring && !supervising ? <div className="px-4 py-2 text-xs text-task-text-muted" role="status">{loadedIdentity === pageIdentity ? `${total} results` : "Searching..."} | {effectiveFilters.subsection === "any" ? "All subsections" : TASK_SUBSECTION_LABELS[effectiveFilters.subsection]} | {calendarScope === "overall" ? "All dates" : calendarScope === "today" ? "Due today, still open from earlier, and done today" : "Open and past the deadline"}</div> : null}
      <>{focusedTaskId?<div className="px-4 py-3 text-sm text-task-text-muted">Selected task | <button className="min-h-11 text-task-accent" onClick={()=>navigateTo("/tasks")}>Return to task feed</button></div>:null}</>{!classic && !exploring && !supervising && workspaceView !== "fms" ? <TaskFilterBar counts={counts} onStatusChange={changeStatus} status={statusFilter} /> : null}

      <div className={classic ? "w-full" : "w-full p-3 sm:p-5"}>
        {supervising && !focusedTaskId ? <Suspense fallback={<div aria-label="Loading supervised work" className="skeleton h-40 rounded-2xl" role="status" />}><SupervisingPanel canAll={canSeeAllSupervision} onNavigate={navigateTo} /></Suspense> : <>
        {keepLoadedTasks ? errorPanel : null}
        {countsError ? <div className="mb-3"><Notice tone="danger">Unable to refresh subsection counts. Reopen Tasks to retry.</Notice></div> : null}
        {workspaceView === "fms" && !exploring && !focusedTaskId && profile && calendarScope === "today" ? <LaterFmsWork actorId={profile.id} onShowAll={() => chooseScope("overall")} refreshKey={dutiesVersion} team={canManage || hasAdminTaskView} /> : null}
        {workspaceView === "fms" && !exploring && !focusedTaskId && profile ? <FmsTaskWorkspace key={`${profile.tenant_id}:${profile.id}`} actorId={profile.id} tenantId={profile.tenant_id} dateScope={calendarScope} onNavigate={navigateTo} /> : board && profile ? <Suspense fallback={<div aria-label="Loading the board" className="skeleton h-[28rem] rounded-[1.375rem]" role="status" />}><TaskBoard actorId={profile.id} capabilityFor={capabilityFor} categoryName={(id) => categoryNames.get(id)} onAction={handleAction} onStatus={(status) => { chooseLayout("list"); changeStatus(status); }} refreshKey={dutiesVersion} renderTask={(task) => taskCard(task, true)} quiet={dutiesOnly} scope={calendarScope} tenantId={profile.tenant_id} type={type} view={workspaceView} /></Suspense> : error && !keepLoadedTasks ? errorPanel : shouldShowTaskLoading(loading || loadedIdentity !== pageIdentity, hasCompletedInitialLoad.current && loadedIdentity === pageIdentity) ? <div aria-label="Loading tasks" className="flex flex-col gap-3">{[0, 1, 2].map((item) => <div className="h-28 animate-pulse rounded-2xl border border-task-border bg-task-muted" key={item} />)}</div> : scopedTasks.length === 0 ? dutiesOnly ? null : <div className="flex min-h-[48dvh] flex-col items-center justify-center px-5 text-center"><span className="mb-5 flex size-20 items-center justify-center rounded-[1.75rem] bg-task-muted text-task-accent"><CheckCircle2 className="size-10" /></span><h2 className="text-2xl font-extrabold tracking-[-0.02em] text-task-text">{emptyState.title}</h2><p className="mt-1 max-w-sm text-sm text-task-text-muted">{emptyState.detail}</p>{"overdue" in emptyState ? <Button className="mt-4" onClick={() => changeStatus("overdue")}>Show overdue tasks</Button> : null}</div> : <div className={classic ? "grid items-start gap-3" : "grid items-start gap-3 max-sm:gap-0 max-sm:divide-y max-sm:divide-task-border max-sm:overflow-hidden max-sm:rounded-2xl max-sm:border max-sm:border-task-border max-sm:bg-task-bg"} data-task-list="">{profile ? scopedTasks.map((task) => <div className="min-w-0" key={task.id}>{exploring && task.id && sections[task.id] ? <span className="mb-1 inline-block rounded-full bg-tint-gold px-2 py-0.5 text-xs font-medium text-task-text">{TASK_SUBSECTION_LABELS[sections[task.id] ?? "mine"]}</span> : null}{task.id && anytimeIds.has(task.id) ? <div className="mb-1 px-1" data-testid="anytime-task-tag"><AnytimeTag /></div> : null}{taskCard(task)}</div>) : null}</div>}
        {showDuties ? <OnDemandDutiesPanel onLoaded={setDuties} onOpenTask={openTask} reloadKey={dutiesVersion} showCards={board || lastTaskPage} /> : null}
        </>}
      </div>

      {!focusedTaskId && !supervising && (workspaceView !== "fms" || exploring) && !board && loadedIdentity === pageIdentity && (!classic || total > TASK_PAGE_SIZE || offset > 0) ? <nav aria-label="Task pages" className="flex items-center justify-center gap-3 px-4 pb-5">
        <Button variant="secondary" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - TASK_PAGE_SIZE))}>Previous</Button>
        <span className="text-sm text-task-text-muted">{total === 0 ? "0 tasks" : `${offset + 1} - ${Math.min(offset + TASK_PAGE_SIZE, total)} of ${total}`}</span>
        <Button variant="secondary" disabled={loading || offset + TASK_PAGE_SIZE >= total} onClick={() => setOffset(offset + TASK_PAGE_SIZE)}>Next</Button>
      </nav> : null}

      {canCreateTasks ? <div className={cn("fixed right-3 z-20 md:right-8", classic && "md:hidden", FLOATING_BUTTON_CLASSES, FLOATING_LEVEL_CLASSES[0], floatingAway && FLOATING_HIDDEN_CLASSES)}>
        <Button aria-label="Create task" className="size-14 rounded-[1.25rem] p-0 shadow-lift md:w-auto md:px-5" onClick={() => void openComposer()}><Plus className="size-6" /><span className="hidden md:inline">Create Task</span></Button>
      </div> : null}

      {composerOpen && canCreateTasks && references && profile ? <TaskComposer key={profile.id} canUseVoice={canUseVoice} data={references} onClose={() => setComposerOpen(false)} onCreated={() => { setComposerOpen(false); void refresh(); void syncGoogleCalendars().catch(() => undefined); }} onSave={createDelegationTask} onSaveSchedule={createScheduledTask} onUploadAttachment={(taskId, file) => uploadTaskAttachment(profile.tenant_id, taskId, file)} profile={profile} /> : null}
      {listOpen ? <Modal onClose={() => setListOpen(false)} title="My task list" tone="light" wide><Suspense fallback={<div aria-label="Loading tasks" className="skeleton h-40 rounded-xl" role="status" />}><AssignedTaskList actionFor={(task) => { const id = task.task_id; return id ? { label: "Open", run: () => { setListOpen(false); openTask(id); } } : null; }} reloadKey={dutiesVersion} userId={null} /></Suspense></Modal> : null}
      {formTarget?.id && formTarget.form_template_id ? (() => { const form = formBundles.find((item) => item.id === formTarget.form_template_id); return form ? <Modal onClose={() => setFormTarget(null)} title={`Required form: ${form.name}`} wide><TaskRequiredForm taskId={formTarget.id ?? ""} requiresUpload={Boolean(formTarget.requires_upload)} definition={{ name: form.name, description: form.description ?? undefined, sections: form.sections, fields: form.fields }} dynamicOptions={formDynamicOptions} templateId={form.id} onCompleted={async () => { setFormTarget(null); void refresh(); }} /></Modal> : <Modal onClose={() => setFormTarget(null)} title="Required form"><Notice tone="danger">The exact required form version is not available to this account.</Notice></Modal>; })() : null}
    </section>
  );
}
