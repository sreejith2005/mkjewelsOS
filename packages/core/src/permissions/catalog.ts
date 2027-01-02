import { ROLE_PAGES, USER_ROLES, type PageId, type UserRole } from "../roleMenu.ts";
import type { OrgScopeAuthority } from "../organization/franchiseScope.ts";

/**
 * How a permission may be configured.
 *
 * - `module`: access to an application section; configurable per role,
 *   department, designation and user.
 * - `action`: a capability inside a section that maps to an existing server
 *   check; configurable per role, designation and user.
 * - `authority`: follows the user's dashboard authority and cannot be
 *   overridden, because the underlying data scope is enforced by the
 *   role-level rules throughout the task engine.
 * - `protected`: reserved for Super Admin authority so permission management
 *   and Developer Mode can never be locked out.
 */
export type PermissionKind = "module" | "action" | "authority" | "protected";

export const DASHBOARD_AUTHORITIES = ["staff", "manager", "admin", "super_admin"] as const;
export type DashboardAuthority = (typeof DASHBOARD_AUTHORITIES)[number];

export const PERMISSION_CATEGORIES = [
  "Home & Dashboard",
  "Tasks",
  "Workflows",
  "Forms",
  "CRM",
  "Calls",
  "Notifications",
  "People",
  "Reports",
  "Master data",
  "Settings",
  "Administration",
  "Assistant",
  "Marketing",
  "Attendance",
  "Help",
] as const;
export type PermissionCategory = (typeof PERMISSION_CATEGORIES)[number];

export type PermissionDefinition = Readonly<{
  key: string;
  kind: PermissionKind;
  category: PermissionCategory;
  label: string;
  description: string;
  defaultRoles: readonly UserRole[];
  pageId: PageId | null;
  /**
   * While franchise isolation is on, holding one of these scope authorities
   * also grants the permission by default (migration 0385). Explicit
   * department, designation and user overrides still decide first.
   */
  scopeAuthorities?: readonly OrgScopeAuthority[];
}>;

const SCOPE_MANAGERS: readonly OrgScopeAuthority[] = ["director", "regional_admin", "hr", "store_manager"];

const ALL_ROLES: readonly UserRole[] = USER_ROLES;
const rolesWithPage = (page: PageId): readonly UserRole[] => USER_ROLES.filter((role) => ROLE_PAGES[role].includes(page));

function modulePermission(key: string, page: PageId, category: PermissionCategory, label: string, description: string): PermissionDefinition {
  return { key, kind: "module", category, label, description, defaultRoles: rolesWithPage(page), pageId: page };
}

/**
 * The permission catalog. Every entry corresponds to functionality that exists
 * today; role defaults reproduce the behaviour that shipped before permissions
 * were configurable. The database seed in migration 0156 must match this list
 * (enforced by `catalog.migration.test.ts`).
 */
export const PERMISSION_CATALOG = [
  modulePermission("home.view", "home", "Home & Dashboard", "Open Home", "Today's work, linked forms, FMS stages, and activity."),
  modulePermission("dashboard.view", "dashboard", "Home & Dashboard", "Open Dashboard", "Operational analytics for the user's authorized scope."),
  { key: "dashboard.view_team_performance", kind: "action", category: "Home & Dashboard", label: "Open the EM report (every employee's performance)", description: "Reports › EM report: every employee's assigned, completed, pending and overdue work, scores, FMS workflow performance and walk-ins. Without it a person sees only their own. Grants no CRM or administrative access.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "supervision.manage", kind: "action", category: "Home & Dashboard", label: "Manage Process Coordinators", description: "Users › Process Coordinators: choose which departments, workflows and employees each Process Coordinator supervises, set backups and temporary coverage, answer coverage gaps, and set automatic reminders. Also allows follow-ups on any supervised work. Needs Users section access.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "supervision.view_all", kind: "action", category: "Home & Dashboard", label: "View every Process Coordinator's supervision", description: "Reports › Supervision for every Process Coordinator in scope, coverage gaps, and the Process Coordinator responsibility list (read only). Without it a Process Coordinator sees only the work they supervise.", defaultRoles: ["super_admin", "admin"], pageId: null },
  modulePermission("tasks.view", "checklist_tasks", "Tasks", "Open Tasks", "Assigned tasks, manual tasks, and task import."),
  { key: "tasks.assign_others", kind: "action", category: "Tasks", label: "Assign tasks to other users", description: "Allow assigning and transferring tasks to other users within the existing branch, department or company scope. Below Manager that is the person's own department; add \"Assign tasks to anyone in the company\" to widen it. Deny restricts task assignment to yourself.", defaultRoles: ALL_ROLES, pageId: null },
  { key: "tasks.assign_cross_location", kind: "action", category: "Tasks", label: "Assign work to other stores and franchises", description: "Choose an employee from another store or franchise when creating a task (Someone at another store). Form Users questions follow their own builder setting instead. The recipient sees only that work. Deny keeps task assignment inside the person's own location.", defaultRoles: ["super_admin", "admin", "manager", "hr", "crm", "staff"], pageId: null },
  // Migration 0402: widens "Assign tasks to other users" from own department to the whole company (Managers and HR included).
  { key: "tasks.assign_company_wide", kind: "action", category: "Tasks", label: "Assign tasks to anyone in the company", description: "With \"Assign tasks to other users\", the Users list shows every active employee in every store and department, including Managers and HR. Admin, Director, Owner and Super Admin accounts are never offered. Franchise isolation still applies.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "tasks.manage_team", kind: "authority", category: "Tasks", label: "Manage team tasks", description: "Create, edit, and delegate tasks for others. Follows Manager authority or higher.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "tasks.voice_assign", kind: "action", category: "Tasks", label: "Assign tasks by voice", description: "Record a voice note that fills in the Assign Task form. Assignee scope is unchanged.", defaultRoles: ["super_admin", "admin", "manager", "hr"], pageId: null },
  { key: "tasks.quick_delegation", kind: "action", category: "Tasks", label: "Quick delegation on Home and Dashboard", description: "Pinned people with a mic each, to assign work by voice. Off for everyone, Super Admin included, until granted here to a named person.", defaultRoles: [], pageId: null },
  { key: "tasks.view_all", kind: "authority", category: "Tasks", label: "View all tasks", description: "Tenant-wide task visibility. Follows Admin authority or higher.", defaultRoles: ["super_admin", "admin"], pageId: null },
  modulePermission("recurring_todo.view", "recurring_todo", "Tasks", "Open Recurring / To-Do", "Recurring schedules, verification, follow-ups, and coverage."),
  modulePermission("task_control.view", "task_templates", "Tasks", "Open Task Control", "Progress, overdue work, evidence, and task templates."),
  modulePermission("fms.view", "fms_builder", "Workflows", "Open FMS", "Run and view FMS workflows."),
  { key: "fms.manage", kind: "action", category: "Workflows", label: "Build and publish FMS flows", description: "Draft, configure data uploads, publish, pause, archive, and delete FMS flows.", defaultRoles: ["super_admin"], pageId: null },
  modulePermission("forms.view", "forms_library", "Forms", "Open Forms Library", "Browse and fill published forms."),
  { key: "forms.manage", kind: "action", category: "Forms", label: "Author forms", description: "Create, edit, publish, and archive form templates.", defaultRoles: ["super_admin", "manager"], pageId: null },
  modulePermission("crm.view", "crm", "CRM", "Use CRM", "Clients, walk-ins, interactions, follow-ups, and documents."),
  { key: "crm.manage_forms", kind: "action", category: "CRM", label: "Manage CRM forms", description: "Choose the Forms Library walk-in form CRM uses, link its questions to CRM answers, and set the Not Bought start date.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.review_duplicates", kind: "action", category: "CRM", label: "Review duplicate customers", description: "Decide whether two customer records flagged \"Possibly same person\" are one person (merge them) or different people (keep or separate them).", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.review_data", kind: "action", category: "CRM", label: "Review customer data", description: "Move a customer set aside for a data problem (wrong number, wrong data and so on) back into the main customer list, or set them aside again.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.export", kind: "action", category: "CRM", label: "Export customers", description: "Tick and download customers from the Clients page as Excel, CSV, a WhatsApp list or phone contacts, with any filter and columns. Every export is recorded with who made it.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.verify", kind: "action", category: "CRM", label: "Verify customers", description: "On a customer's page, record what a call or visit confirmed for one number: right person, number right, could not confirm, or wrong number. Only for customers the person can open.", defaultRoles: ["super_admin", "admin", "manager", "crm"], pageId: null },
  { key: "customers.trusted_sources", kind: "action", category: "CRM", label: "Choose trusted sheets", description: "Mark sheet tabs whose rows verify their customers' numbers, after seeing the impact, and stop trusting them. Can also withdraw anyone's check.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.edit", kind: "action", category: "CRM", label: "Edit customers", description: "Correct any field on a customer's page: remove a wrong value, choose the right one, or confirm it as final so that no sheet changes it. Mark a lead as a client or the reverse, and undo a change. Nothing is erased, and every change is recorded with who made it and why.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "customers.edit_identity", kind: "action", category: "CRM", label: "Correct customer names and numbers", description: "On a customer's page, correct the main name, remove a wrong name or confirm one as final, and add a phone number, remove one that is not theirs, make one the main number or change its kind.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "customers.view_edit_history", kind: "action", category: "CRM", label: "See customer edit history", description: "See every correction made on a customer's page: before, after, who, when and why.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  modulePermission("notifications.view", "notifications", "Notifications", "Open Notifications", "The notification inbox."),
  { key: "notifications.manage", kind: "action", category: "Notifications", label: "Manage notification rules", description: "Templates, rules, reminders, alert hours, and delivery logs.", defaultRoles: ["super_admin"], pageId: null },
  { ...modulePermission("users.view", "users", "People", "Open Users", "Employee directory."), scopeAuthorities: SCOPE_MANAGERS },
  { key: "users.manage", kind: "action", category: "People", label: "Create and edit users", description: "Invite employees and edit their profiles.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "users.delete", kind: "action", category: "People", label: "Delete users", description: "Delete an employee for good: login removed, personal details wiped, hidden from Users. Past work stays as Removed employee.", defaultRoles: ["super_admin"], pageId: null },
  modulePermission("availability.view", "availability", "Attendance", "Open working status and leave", "Open Attendance > Team > Working status and the Leave tab (Availability until 0609). Without Attendance access, only these."),
  { key: "availability.manage_others", kind: "action", category: "Attendance", label: "Record availability for others", description: "Mark other employees absent or present.", defaultRoles: ["super_admin", "admin", "manager", "hr"], pageId: null },
  { key: "availability.review_leave", kind: "action", category: "Attendance", label: "Review leave requests", description: "Approve or reject leave applications. Approval also requires availability management.", defaultRoles: ["super_admin", "admin", "hr"], pageId: null },
  { key: "availability.view_leave_summary", kind: "action", category: "Attendance", label: "View office leave summary", description: "Read leave requests and status across the organization.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "availability.apply_leave_exception", kind: "action", category: "Attendance", label: "Apply despite leadership exemption", description: "Permit a named leadership account to submit its own leave requests.", defaultRoles: [], pageId: null },
  { key: "availability.delete_leave", kind: "protected", category: "Attendance", label: "Delete leave requests", description: "Remove individual or selected leave requests with audit evidence. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  modulePermission("reports.view", "reports", "Reports", "Open Reports", "Preview the reports available to the user's level."),
  { key: "reports.export", kind: "action", category: "Reports", label: "Export reports", description: "Request private CSV exports of the reports the user can view.", defaultRoles: ALL_ROLES, pageId: null },
  modulePermission("dropdowns.view", "dropdown_master", "Master data", "Open Dropdown Master", "Master dropdown values."),
  { key: "dropdowns.manage", kind: "action", category: "Master data", label: "Change dropdown values", description: "Create, rename, reorder, and deactivate master values.", defaultRoles: ["super_admin"], pageId: null },
  modulePermission("settings.view", "settings", "Settings", "Open Settings", "Account identity and personal preferences."),
  { key: "settings.manage_organization", kind: "action", category: "Settings", label: "Manage organization settings", description: "Tenant name, currency, timezone, and export limits.", defaultRoles: ["super_admin"], pageId: null },
  { key: "settings.manage_branch", kind: "action", category: "Settings", label: "Manage branch defaults", description: "Branch report defaults (own branch unless Super Admin).", defaultRoles: ["super_admin", "manager"], pageId: null },
  { key: "daily_checklists.manage", kind: "action", category: "Settings", label: "Manage daily checklists", description: "Designation daily checklist content.", defaultRoles: ["super_admin", "hr"], pageId: null },
  { key: "permissions.manage", kind: "protected", category: "Administration", label: "Manage permissions", description: "Role, designation, and user permissions and dashboard authority. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  { key: "developer_mode.manage", kind: "protected", category: "Administration", label: "Manage Developer Mode", description: "Enable or disable sections and use disabled sections. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  { key: "organization.manage", kind: "protected", category: "Administration", label: "Manage organization structure", description: "Create and edit branches and departments. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  modulePermission("assistant.view", "ask_kiara", "Assistant", "Use Ask Kiara", "Ask Kiara about your own work, using JewelOS, and company SOPs. Answers stay within the user's access."),
  { key: "assistant.voice", kind: "action", category: "Assistant", label: "Ask Kiara by voice", description: "Record a spoken question for Ask Kiara. The transcript is shown for editing before it is sent.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "assistant.answer_escalations", kind: "action", category: "Assistant", label: "Answer escalated questions", description: "See and answer questions employees in the user's reporting line escalate from Ask Kiara.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "assistant.view_insights", kind: "action", category: "Assistant", label: "View Ask Kiara insights", description: "SOP knowledge estimates for employees in the user's scope. No transcripts.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "assistant.manage_knowledge", kind: "action", category: "Assistant", label: "Manage the knowledge base", description: "Upload, replace, edit, deactivate, and delete SOP documents Kiara answers from.", defaultRoles: ["super_admin"], pageId: null },
  { key: "assistant.manage_limits", kind: "protected", category: "Assistant", label: "Manage Ask Kiara limits", description: "Daily question limits, per-user exceptions, and retention. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  { key: "module.sales_recording", kind: "module", category: "Workflows", label: "Open Store Intelligence", description: "Recorded customer chats, their reviews and what to do next. Recording also needs the permission below.", defaultRoles: ["super_admin", "admin", "manager"], pageId: "sales_recording" },
  { key: "recording.capture", kind: "action", category: "Workflows", label: "Record sales conversations", description: "Start consented recording in the user's active branch. Explicit pilot grant required.", defaultRoles: [], pageId: null },
  { key: "recording.review", kind: "action", category: "Workflows", label: "Review branch recordings", description: "Review recordings within manager authority and branch scope. People who are not managers also need the choice “Alerts and chats of stores” in Users > Edit > Section access.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "recording.coach", kind: "action", category: "Workflows", label: "Follow chats live and get live alerts", description: "Read a customer chat while it is being recorded, and be told when a sale needs help or something serious was said. For managers, Admin and Super Admin in their own stores, and for people chosen in Users > Edit > Section access.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "recording.manage_rubric", kind: "action", category: "Workflows", label: "Manage sales score rubric and SOP versions", description: "Create MK Sales Score rubric versions and SOP versions, activate a rubric and approve SOP text written by someone else.", defaultRoles: ["super_admin"], pageId: null },
  { key: "recording.analytics_all_branches", kind: "action", category: "Workflows", label: "See Store Intelligence analytics for every branch", description: "Analytics figures and the lists behind them for every branch. Opening a conversation still needs review access to its branch.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "recording.delete", kind: "action", category: "Workflows", label: "Delete a recorded conversation", description: "Remove a conversation's audio, transcript and coaching for good. A reason is asked for and kept in the audit log.", defaultRoles: ["super_admin"], pageId: null },
  { key: "recording.download_audio", kind: "action", category: "Workflows", label: "Download recorded audio", description: "Save a conversation's audio as a file. Every download is recorded in the audit log.", defaultRoles: ["super_admin"], pageId: null },
  { key: "franchise.manage", kind: "protected", category: "Administration", label: "Manage franchises and data scope", description: "Create franchises, map stores to them, grant Director, Regional Admin, HR and store scope, transfer employees between franchises and switch franchise isolation. Super Admin authority only.", defaultRoles: ["super_admin"], pageId: null },
  { key: "users.manage_scoped", kind: "action", category: "People", label: "Create and edit users in own scope", description: "Create and edit ordinary employees only in the franchise or stores the person is responsible for. Never administrators, other franchises or company-wide settings.", defaultRoles: ["super_admin"], pageId: null, scopeAuthorities: SCOPE_MANAGERS },
  // Migration 0397: only Super Admin deletes work; Admin and Directors add franchises and stores.
  { key: "tasks.delete", kind: "action", category: "Tasks", label: "Delete tasks", description: "Delete tasks, recurring series and task templates. Completed history is kept. Super Admin by default.", defaultRoles: ["super_admin"], pageId: null },
  { key: "organization.add_locations", kind: "action", category: "Administration", label: "Add franchises and stores", description: "Admin adds franchises and stores anywhere; a Director adds stores to a franchise they oversee. Editing or moving existing franchises and stores stays with Super Admin.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "users.franchise_access", kind: "action", category: "People", label: "Choose franchises for Directors", description: "In Users: make someone a Director and choose the franchises and stores they see. Only for people who see every store themselves.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.view_sensitive", kind: "action", category: "CRM", label: "See sensitive customer fields", description: "See and filter sensitive customer fields such as community, on profiles, the Clients page, filters, search and exports.", defaultRoles: ["super_admin", "admin", "manager", "crm", "staff"], pageId: null },
  { key: "customers.view_data_quality", kind: "action", category: "CRM", label: "See data standards", description: "Open Data standards: how each customer field is standardized, the values to review, rules and reference values.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.suggest_mappings", kind: "action", category: "CRM", label: "Suggest data mappings", description: "Suggest how a written value should be read; a suggestion waits for someone who can approve.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.approve_mappings", kind: "action", category: "CRM", label: "Approve data mappings", description: "Approve how ordinary written values are read (for example MUMBAI is Mumbai), and record verified corrections.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.manage_reference_values", kind: "action", category: "CRM", label: "Manage reference values", description: "Create, rename, add other names to, deactivate and merge the approved values of customer fields.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.approve_high_impact", kind: "action", category: "CRM", label: "Approve high-impact data mappings", description: "Approve mappings that touch more than 500 customers, move a value to another field, or concern a sensitive field.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.manage_field_policies", kind: "action", category: "CRM", label: "Manage field standards", description: "Turn standardization on or off for a customer field.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.reprocess_data", kind: "action", category: "CRM", label: "Reprocess customer data", description: "Read every answer of a field again with the current rules.", defaultRoles: ["super_admin"], pageId: null },
  { key: "customers.rollback_standards", kind: "action", category: "CRM", label: "Roll back data rules", description: "End an approved rule, so its values are read again without it.", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0513: the CRM workspace.
  { key: "crm.walkin", kind: "action", category: "CRM", label: "Register walk-ins and fill walk-in forms", description: "Register clients arriving at their own store, work the CRM queue and submit the walk-in form, which records the visit on the customer.", defaultRoles: ["super_admin", "admin", "manager", "crm"], pageId: null },
  { key: "crm.manage_queue", kind: "action", category: "CRM", label: "Manage CRM queues and CRM on duty", description: "See every walk-in queue of the stores the person manages, reassign or cancel entries, choose today's CRM on duty and each store's CRM list.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "crm.referrals", kind: "action", category: "CRM", label: "Add referrals", description: "Add up to 20 referrals a customer gave and see the referrals added.", defaultRoles: ["super_admin", "admin", "manager", "crm"], pageId: null },
  { key: "crm.gift_entries", kind: "action", category: "CRM", label: "Offer gift data", description: "Record gift certificates given to clients (Accounts), see gift history and link an entry to its client later. Needs CRM access too.", defaultRoles: ["super_admin"], pageId: null },
  { key: "crm.version_two", kind: "action", category: "CRM", label: "Use CRM V2", description: "Open CRM V2 inside CRM: + Add client entry (find a customer by number) and each customer's Client 360 with the full journey. CRM V2 holds the customers captured in the app (walk-ins, referrals, gifts, forms), kept apart from the main client database; needs CRM access too.", defaultRoles: ["super_admin", "admin", "manager", "crm"], pageId: null },
  { key: "customers.merge", kind: "action", category: "CRM", label: "Merge customers", description: "On a customer's page, merge another customer into this one after comparing the two side by side, choosing which values stay, and undo a merge.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "customers.edit_relationships", kind: "action", category: "CRM", label: "Edit family and referrals", description: "On a customer's page, add a customer to the family, take a member out, confirm a member, set or clear who referred the customer, and undo these. Sheets read again do not change these decisions.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "customers.view_full_phone", kind: "action", category: "CRM", label: "See full customer numbers", description: "See customers' mobile numbers in full everywhere in CRM. CRM staff and salespeople have it by default; switch it off or on for anyone in Permission Management. Without it, numbers show only their last 4 digits (••••••1234).", defaultRoles: ["super_admin", "admin", "manager", "crm", "staff"], pageId: null },
  modulePermission("marketing.view", "marketing", "Marketing", "Open Marketing", "Own marketing activities and, for store managers, the activities at their store. Everyone who is given marketing work needs this."),
  { key: "marketing.view_all", kind: "action", category: "Marketing", label: "See all marketing", description: "Every campaign, activity, agency and report in the person's stores and brands, with budgets and expenses.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.manage", kind: "action", category: "Marketing", label: "Plan campaigns", description: "Create and change plans, campaigns, activities, agencies, influencers and proposals, and send them for approval. A campaign's owner can do this in their own campaign.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.approve", kind: "action", category: "Marketing", label: "Approve marketing", description: "Decide plans, budgets, proposals, scope changes, scorecards and campaign closure where no approver is named. Nobody approves their own request.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.verify", kind: "action", category: "Marketing", label: "Verify marketing reports", description: "MIS work: accept or reject evidence, verify completion and performance reports, confirm results, and reopen reports with a reason.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.finance", kind: "action", category: "Marketing", label: "Record marketing money", description: "Record expenses, invoices, payments, yearly budgets and who carries a shared expense. Shows amounts.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.meetings", kind: "action", category: "Marketing", label: "Manage marketing meetings", description: "Schedule marketing review meetings, write minutes and turn action points into tasks.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.export", kind: "action", category: "Marketing", label: "Export marketing reports", description: "Download marketing reports as Excel. Every download is recorded.", defaultRoles: ["super_admin", "admin"], pageId: null },
  { key: "marketing.settings", kind: "action", category: "Marketing", label: "Change Marketing settings", description: "Workstreams, activity types, KPIs, report templates, approvers, reminders and brand access.", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0586: Query Studio.
  { key: "query_studio.run", kind: "action", category: "Reports", label: "Use Query Studio", description: "Ask for client database lists in plain language, the builder or the SQL subset (Reports > Query Studio). Results still follow the person's own CRM access, masking and limits. Super Admin only by default (migration 0586).", defaultRoles: ["super_admin"], pageId: null },
  { key: "query_studio.save", kind: "action", category: "Reports", label: "Save Query Studio queries", description: "Save named queries to run again later. Each person sees only their own saved queries.", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0588 / 0590, a section of its own since 0591 (owner 2026-12-21): Calls, on the CRM V1 client database.
  modulePermission("calls.view", "calls", "Calls", "Open Calls", "Open the Calls section (main menu): Home numbers, the clients given to the person to call, their call log and follow-ups. No CRM access needed: the person sees only the clients given to them, the numbers they dial and the clients who call them."),
  { key: "crm.make_calls", kind: "action", category: "Calls", label: "Make calls", description: "Call clients from JewelOS: over the person's own SIM in the Android app (talk time and the phone's recording are saved), or through the phone's dialler on an iPhone or a computer. Every call goes on the client's Timeline and the after-call sheet records the outcome and the next follow-up (migration 0588).", defaultRoles: ["super_admin", "admin", "manager", "crm"], pageId: null },
  { key: "crm.calling_lists", kind: "action", category: "Calls", label: "Manage calling lists", description: "Create calling lists, add clients by Client ID or number, give them to callers, move clients to another caller and take them off a list. Without it a person only calls the clients given to them.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "crm.review_calls", kind: "action", category: "Calls", label: "Review calls", description: "See everyone's calls: Home for the team, the Team report (assigned, called, pending, connected, not connected, interested per person), the call log and recordings. Without it a person sees only their own.", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "crm.upload_calls", kind: "action", category: "Calls", label: "Upload calling lists", description: "Upload a CSV of clients to call (client name, number, offer, the person to call) and give the calls to anyone: rows naming a person go to that person, the rest are shared in turn among the people chosen. Numbers that are not clients yet become clients. Give it to a department such as MIS, or to single people (migration 0590).", defaultRoles: ["super_admin"], pageId: null },
  { key: "crm.call_insights", kind: "action", category: "Calls", label: "See call insights", description: "Switch recording reading on, and see what each recorded call says (interested or not, a visit and when, call back, wrong number) read from the recording by fixed rules, highlighted where it differs from the caller's sheet or the caller filled nothing. Shows transcripts of customer calls; Super Admin only by default.", defaultRoles: ["super_admin"], pageId: null },
  { key: "crm.export_calls", kind: "action", category: "Calls", label: "Download call reports", description: "Download the calling report as a CSV (counts per person and offer, no customer details). Without it a person sees the numbers on screen only (migration 0591).", defaultRoles: ["super_admin", "admin", "manager"], pageId: null },
  { key: "calls.link_form", kind: "action", category: "Calls", label: "Link the interaction form", description: "Choose the Forms Library form that opens in every call's after-call sheet, under how the call went (Calls > Lists). A calling list's own form still comes first for its calls (migration 0595).", defaultRoles: ["super_admin"], pageId: null },
  { key: "calls.delete", kind: "action", category: "Calls", label: "Delete calls", description: "Delete calls from Calls > Call log, for example test and demo calls, with their Timeline entries. Each deletion is kept in the audit log (migration 0596).", defaultRoles: ["super_admin"], pageId: null },
  { key: "calls.phone_history", kind: "action", category: "Calls", label: "Take calls from the phone's history", description: "In the Android app, every call on the person's phone (made from the phone's own dialler, received, missed, rejected, and WhatsApp calls) goes into Calls by itself. Without it only calls placed with JewelOS's Call button are saved, and earlier calls taken from the phone are not shown. On for the CRM and Sales departments (migration 0615).", defaultRoles: ["super_admin", "crm"], pageId: null },
  { key: "calls.phone_alerts", kind: "action", category: "Calls", label: "Told when a phone's calls stop", description: "Get an alert on the phone and a pop-up in JewelOS as soon as somebody's calls stop coming, with the person and the reason (signed out, call history not allowed, phone not answering, calls missing). For people who also see Calls (migration 0657).", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0587: Attendance.
  modulePermission("attendance.view", "attendance", "Attendance", "Open Attendance", "See own attendance days, ask for corrections and see own published salary slips."),
  { key: "attendance.check_in", kind: "action", category: "Attendance", label: "Check in and out", description: "Check in and out from the phone or computer at the person's allowed locations (or anywhere, or away on a visit, as HR sets for them).", defaultRoles: ["super_admin", "admin", "manager", "hr", "crm", "staff", "doer", "housekeeping"], pageId: null },
  { key: "attendance.view_team", kind: "action", category: "Attendance", label: "See team attendance", description: "Daily, weekly and monthly attendance of everyone in the person's stores. Process Coordinators see it without this permission while Attendance > Setup > Rules allows it.", defaultRoles: ["super_admin", "admin", "manager", "hr"], pageId: null },
  { key: "attendance.review", kind: "action", category: "Attendance", label: "Approve attendance corrections", description: "Approve or reject regularization requests of people in the person's stores. Nobody decides their own.", defaultRoles: ["super_admin", "admin", "hr"], pageId: null },
  { key: "attendance.manage", kind: "action", category: "Attendance", label: "Set up attendance", description: "Check-in locations, who checks in where (several places, anywhere, visits), shifts, holidays and moved week offs. The Rules tab has its own switch below.", defaultRoles: ["super_admin", "admin", "hr"], pageId: null },
  { key: "attendance.rules", kind: "action", category: "Attendance", label: "Change attendance rules", description: "Attendance > Setup > Rules: shift times for everyone, the start date, automatic absence, Check in first, who does not check in, the face check and the salary rules. Works only together with Set up attendance.", defaultRoles: ["super_admin", "admin"], pageId: null },
  // attendance.payroll went in 0625: salary has its own list, Attendance > Salary > Who sees salary.
  { key: "attendance.audit", kind: "action", category: "Attendance", label: "See attendance alerts and history", description: "Attendance > Audit: attempts to misuse check-in, where everyone checked in, and every change to attendance and leave with who made it (migration 0620). Super Admins only until given.", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0617: Training Videos. The videos show sample data only, and each person is offered those of their own sections.
  modulePermission("training.view", "training", "Help", "Open Training Videos", "Short how-to videos for the sections the person can open, and the welcome journey on a new device."),
  // Migration 0653: saved filters of the Client database.
  { key: "customers.manage_saved_filters", kind: "action", category: "CRM", label: "Manage shared client filters", description: "In the Client database, share a saved filter with everyone, change or delete a shared one, keep its clients out of All clients, and add or remove single clients by hand. Everyone who can open the Client database saves and uses their own without it.", defaultRoles: ["super_admin"], pageId: null },
  // Migration 0661: the Clients list.
  { key: "customers.delete", kind: "action", category: "CRM", label: "Delete clients", description: "In the Client database, delete one client or many at once, see who was deleted and put them back. A deleted client is in no list, search, count, export or calling list, and the sheets do not bring them back; a store visit or a purchase does.", defaultRoles: ["super_admin"], pageId: null },
] as const satisfies readonly PermissionDefinition[];

export type PermissionKey = (typeof PERMISSION_CATALOG)[number]["key"];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_CATALOG.map((item) => item.key);

const CATALOG_BY_KEY = new Map<string, PermissionDefinition>(PERMISSION_CATALOG.map((item) => [item.key, item]));

export function getPermissionDefinition(key: string): PermissionDefinition | undefined {
  return CATALOG_BY_KEY.get(key);
}

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === "string" && CATALOG_BY_KEY.has(value);
}

/** Only these kinds accept role, designation, or user configuration. */
export function isConfigurablePermission(key: PermissionKey): boolean {
  const kind = CATALOG_BY_KEY.get(key)?.kind;
  return kind === "module" || kind === "action";
}

/** Granted only by an explicit user override, never by role (Super Admin included): 0181, 0517. */
export const EXPLICIT_GRANT_ONLY: ReadonlySet<string> = new Set(["availability.apply_leave_exception", "tasks.quick_delegation"]);

/** Departments configure every section and action (0572), except what is given only person by person. */
export function isDepartmentConfigurablePermission(key: PermissionKey): boolean {
  return isConfigurablePermission(key) && !EXPLICIT_GRANT_ONLY.has(key);
}

/** Actions that only show more, and change nothing: "View only" gives them, everything else that is not a section changes something. */
const VIEW_ACTIONS: ReadonlySet<string> = new Set([
  "dashboard.view_team_performance", "supervision.view_all", "availability.view_leave_summary", "attendance.view_team", "attendance.audit",
  "customers.view_edit_history", "customers.view_sensitive", "customers.view_data_quality", "customers.view_full_phone", "crm.version_two",
  "crm.review_calls", "crm.call_insights", "marketing.view_all", "assistant.view_insights", "recording.review", "recording.analytics_all_branches", "recording.coach",
]);
/** Whether a permission lets a person look (a section, or an action that only shows more) rather than change. */
export const isViewPermission = (key: PermissionKey): boolean => CATALOG_BY_KEY.get(key)?.kind === "module" || VIEW_ACTIONS.has(key);

/** The section-access permission for each page that has one. */
export const PAGE_VIEW_PERMISSION: Readonly<Partial<Record<PageId, PermissionKey>>> = Object.freeze(
  Object.fromEntries(
    PERMISSION_CATALOG.flatMap((item) => (item.pageId ? [[item.pageId, item.key]] : [])),
  ) as Partial<Record<PageId, PermissionKey>>,
);

/**
 * Page ids that live inside another section: legacy ids, and sections merged into another one. They are no menu entry
 * and no Developer Mode section of their own (isSectionDestination); their availability follows the parent section, so
 * Developer Mode cannot be bypassed through an old link. The database keeps the same pairs in module_enabled()
 * (sectionParents.migration.test.ts). To merge a section into another, add it here and in the next migration's
 * module_enabled(), and give its screens Developer Mode parts under the parent.
 */
export const SECTION_PARENT: Readonly<Partial<Record<PageId, PageId>>> = Object.freeze({
  fms_tasks: "fms_builder",
  task_evidence: "task_templates",
  delegation_tasks: "checklist_tasks",
  // Availability's board and leave are Attendance > Team > Working status and Attendance > Leave (0609, 0611).
  availability: "attendance",
});
