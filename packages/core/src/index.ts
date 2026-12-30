export * from "./recording";
export * from "./salesScore";
export * from "./staleSave";
export type {
  CompositeTypes,
  Database,
  Enums,
  Json,
  Tables,
  TablesInsert,
  TablesUpdate,
} from "./database.types";
export {
  ALL_MENU_ITEMS,
  IMPLEMENTED_PAGE_IDS,
  PAGE_IDS,
  ROLE_PAGES,
  USER_ROLES,
  allowedPages,
  canAccessPage,
  getMenuForRole,
  getImplementedMenuForRole,
  getLauncherMenuForRole,
  getPageForPath,
  isImplementedPage,
} from "./roleMenu";
export { attendanceStatusPath, CALL_SHEET_PATH, DEVELOPER_MODE_PATH, LEGACY_AVAILABILITY_PATH, LEGACY_RECURRING_TODO_PATH, PUBLISH_UPDATE_PATH, QUERY_STUDIO_PATH, TASK_IN_LOOP_PATH } from "./roleMenu";
export type { LauncherMenuItem, MenuItem, PageId, UserRole } from "./roleMenu";
export {
  isUserAvailableForRecurringTask,
  kolkataDateKey,
  materializeRecurringSchedule,
  recurrenceOccurrenceDates,
  resolveRecurringAssignment,
  shouldGenerateRecurringTask,
} from "./recurrence";
export * from "./recurrenceBuilder";
export * from "./scheduledTask";
export type {
  RecurringAssignment,
  RecurringAvailabilityProfile,
} from "./recurrence";
export { calculateDelayMinutes, calculateSla } from "./sla";
export type { SlaResult, SlaStatus } from "./sla";
export {
  countTaskFeedStatuses,
  effectiveTaskDeadline,
  groupTaskFeedRows,
  isTaskFeedItemInCurrentDayOrOverdue,
  isRecurringOrWorkflowTask,
  isTaskFeedItemOverdue,
  splitAssignedTaskFeed,
  splitWatchedTaskFeed,
  taskFeedCurrentOrOverdueFilter,
  taskMatchesStatus,
} from "./taskFeed";
export type { GroupedTaskFeedRow, SplittableAssignedTask, TaskFeedLike, TaskFeedStatusFilter } from "./taskFeed";
export {
  autoAssignFromDepartment,
  buildVoiceTaskDraft,
  matchDepartmentByLabel,
  matchPersonBySpokenName,
  resolveVoiceAssignment,
  VOICE_TASK_SPEAKING_EXAMPLE,
  VOICE_TASK_SPEAKING_GUIDE,
  voiceDraftGapMessage,
  voiceDraftGaps,
} from "./voiceTaskDraft.ts";
export type {
  VoiceAssignmentCandidate,
  VoiceAssignmentResolution,
  VoiceAvailabilityEntry,
  VoiceDepartment,
  VoiceDraftGap,
  VoiceResolutionContext,
  VoiceSpeakingStep,
  VoiceTaskDraft,
  VoiceTaskHints,
  VoiceTaskMode,
  VoiceTaskPriority,
} from "./voiceTaskDraft.ts";
export {
  isValidTimeZone,
  resolveVoiceDeadline,
  VOICE_DEADLINE_DEFAULT_TIME,
  VOICE_DEADLINE_DEFAULT_TIME_ZONE,
  zonedDateKey,
  zonedWallTimeToInstant,
} from "./voiceDeadline.ts";
export type { VoiceDeadline, VoiceDeadlineInput, VoiceDeadlineStatus } from "./voiceDeadline.ts";
export { readVoiceTaskLocally } from "./voiceLocalHints.ts";
export type { LocalVoiceContext, LocalVoiceReading } from "./voiceLocalHints.ts";
export { matchPersonByLabel, normalizePersonLabel, personNameKey } from "./personMatching";
export type { PersonMatchCandidate } from "./personMatching";
export { normalizeTaskParticipants } from "./taskParticipants";
export type { TaskParticipants } from "./taskParticipants";
export * from "./taskCoverage.ts";
export * from "./weekOff.ts";
export * from "./leave.ts";
export { calculateTaskChecklistProgress } from "./taskChecklist";
export type { TaskChecklistProgress, TaskChecklistProgressItem } from "./taskChecklist";
export { calculateDailyChecklistProgress, validateDailyChecklistDraft, dailyChecklistStatusKey } from "./dailyChecklist";
export type { DailyChecklistDraft, DailyChecklistItem, DailyChecklistStatus } from "./dailyChecklist";
export { canReviewTask, deriveTaskMutationCapability } from "./taskCapabilities";
export type { TaskMutationCapability } from "./taskCapabilities";
export { deriveTaskAuthoringCapability } from "./taskAuthoringCapabilities";
export type { TaskAuthoringCapability, TaskAuthoringScope } from "./taskAuthoringCapabilities";
export { buildManualTaskCreateRequests, canShareManualTask, taskPriorityChoices } from "./manualTaskDraft";
export type {
  ManualTaskAssignmentMode,
  ManualTaskChecklistItem,
  ManualTaskCreateRequest,
  ManualTaskDraftError,
  ManualTaskDraftInput,
  ManualTaskDraftResult,
  ManualTaskEligiblePerson,
  ManualTaskMode,
  ManualTaskPayload,
  ManualTaskPriority,
} from "./manualTaskDraft";
export {
  ADMIN_SET_PASSWORD_LENGTH,
  validateAdminSetPassword,
  OWN_PASSWORD_MAX_LENGTH,
  OWN_PASSWORD_MIN_LENGTH,
  validateOwnPasswordChange,
} from "./userCredentials";
export { eligibleBuddies, type BuddyCandidate, type BuddyScope } from "./buddyEligibility";
export { isActiveEmployee, isFormerEmployee, isSharedAdminAccount, type EmploymentState } from "./formerEmployees";
export * from "./forms";
export * from "./fms";
export * from "./notifications";
export * from "./crmEmbed";
// CRM form linking (crmForms, crmWalkinFormCopy) is imported from "@jewelos/core/crmForms",
// so only the CRM pages carry it, not the startup bundle.
export * from "./analytics";
export * from "./reports";
export * from "./settings";
export * from "./permissions";
export * from "./organization/franchiseScope";
export * from "./organization/crossLocation";
export * from "./identity";
export * from "./taskImport";
export * from "./taskImport/index";
export * from "./taskCardState";
export * from "./dueLabel";
export * from "./dayHalfDeadline";
export * from "./taskPage";
export * from "./taskLinks";
export * from "./taskDetails";
export * from "./availability";
export * from "./recurringTodo";
export * from "./onDemandDuties";
export * from "./dropdownMaster.ts";
export * from "./taskControlView.ts";
export * from "./taskControlDescriptions";
export { createRefreshCoordinator } from "./realtime/refreshCoordinator";
export * from "./assistant/index.ts";

export * from "./taskSearch";
export * from "./reports/customerExports";
export {
  REASSIGN_BATCH_SIZE,
  batchReassignPlan,
  parseReassignCandidates,
  parseReassignResult,
  planReassignAll,
  planReassignSelected,
  reassignPlanSize,
  type ReassignAllOptions,
  type ReassignCandidates,
  type ReassignPlan,
  type ReassignResult,
  type ReassignSkipped,
  type ReassignTaskCandidate,
  type ReassignWorkCandidate,
} from "./taskReassignment";
export * from "./phone";
export * from "./security/refusal";
export * from "./customerMaster";
export * from "./calling/calling";
export * from "./calling/diagnostics";
export { insightInterestLabel, type CallInsight, type InsightInterest } from "./calling/insights";
export type { CallingFunctions } from "./calling/rpc";
export * from "./queryStudio";
export * from "./marketing/menu";
export * from "./navigationGroups";
export * from "./homeDelegation";
export * from "./taskPenalty";
