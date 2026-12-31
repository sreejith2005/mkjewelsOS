import { PageTitle } from "@/components/shell/sectionChrome";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  KeyRound,
  MoreVertical,
  Network,
  Plus,
  Search,
  Trash2,
  ArrowRightLeft,
  UserCog,
} from "@/components/icons";
import { hasPermission,
  ADMIN_SET_PASSWORD_LENGTH,
  userFormLocationChoices,
  type MyOrgScope,
  eligibleBuddies,
  USER_ROLES,
  validateAdminSetPassword,
  type Json,
  type UserRole,
} from "@jewelos/core";
import { supabase } from "@jewelos/api-client";
import { useAuth } from "@/auth/AuthContext";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { refreshSessionForSensitiveAction } from "@/lib/edgeSession";
import { OrganizationManager } from "@/features/users/OrganizationManager";
import { ManagersPicker } from "@/features/users/ManagersPicker";
import { WeekOffPicker } from "@/features/users/WeekOffPicker";
import { PersonNumbers } from "@/features/users/OfficialNumbers";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { useFeature } from "@/lib/features";
import { DIRECTOR_CHOICE, EMPTY_DIRECTOR_SCOPE, directorScopeIsEmpty } from "@/features/users/DirectorScopePicker";
import { setUserCustomRole, type CustomRoleList } from "@jewelos/data/users/customRoles";
import { FranchiseAccess } from "@/features/users/FranchiseAccess";
import { endDirector, saveDirector, type DirectorScope } from "@jewelos/data/users/franchise";
import { edgeFunctionErrorMessage, initials, PHONE_PATTERN, titleCase, roleTitle } from "@/lib/format";
import type { Branch, Department, DropdownMaster, UserProfile } from "@/types";
import { pushPage, useBackTab } from "@/lib/backStack";

/** The right to choose franchises (0676); a Super Admin has it before that migration too. */
const mayChooseFranchises = (access: Parameters<typeof hasPermission>[0], superAdmin: boolean) => superAdmin || (hasPermission(access, "users.manage") && hasPermission(access, "users.franchise_access"));
/** Somebody whose designation or department says Director, whatever their System role: franchise access is offered for them too. */
const directorLike = (data: Data, designationId: string, departmentId: string) =>
  /\bdirector\b/i.test(data.dropdowns.find((item) => item.id === designationId)?.label ?? "") || /^(management|leadership)$/i.test(data.departments.find((item) => item.id === departmentId)?.name.trim() ?? "");

/** A System role choice: a stored role, or Director (the Admin role limited to chosen franchises and stores). */
type CustomChoice = `custom:${string}`;
type RoleChoice = UserRole | typeof DIRECTOR_CHOICE | CustomChoice;
const customIdOf = (choice: RoleChoice): string | null => (choice.startsWith("custom:") ? choice.slice(7) : null);
function toRoleChoice(value: string): RoleChoice | null {
  if (value === DIRECTOR_CHOICE) return DIRECTOR_CHOICE;
  if (value.startsWith("custom:")) return value as CustomChoice;
  return (USER_ROLES as readonly string[]).includes(value) ? (value as UserRole) : null;
}
const roleChoiceLabel = (role: RoleChoice) => (role === DIRECTOR_CHOICE ? "Director" : roleTitle(role));
/** The roles a person can be given. CRM is not one since 0572: Staff of the CRM department have its access by themselves. */
const GIVEN_ROLES: readonly UserRole[] = USER_ROLES.filter((role) => role !== "crm");
/** Role choices in hierarchy order, with Director right after Admin when offered. */
function roleChoices(roles: readonly UserRole[], director: boolean): RoleChoice[] {
  return roles.flatMap((role): RoleChoice[] => (director && role === "admin" ? [role, DIRECTOR_CHOICE] : [role]));
}

const ACCOUNT_STATUSES = [
  "active",
  "invited",
  "inactive",
  "suspended",
  "left",
] as const;
type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
/** The account states Users offers; Left comes only from the resignation workflow. */
const EDITABLE_ACCOUNT_STATUSES = ["active", "inactive"] as const satisfies readonly AccountStatus[];
export type Data = {
  profiles: UserProfile[];
  branches: Branch[];
  departments: Department[];
  dropdowns: DropdownMaster[];
  /** Franchise groups (0385); empty until the owner creates them. */
  franchises?: { id: string; name: string; is_active: boolean }[];
  /** The caller's own scope snapshot; shapes choices only, the server decides. */
  scope?: MyOrgScope | null;
  /** Roles the company made (0631) and who has them. */
  customRoles?: CustomRoleList;
};

/** Select value for stores not yet mapped to a franchise. */
const UNMAPPED = "__unmapped__";
const EMPTY: Data = {
  profiles: [],
  branches: [],
  dropdowns: [],
  departments: [],
};
const dateOnly = (value: string | null) => value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
function Status({ value }: { value: AccountStatus }) {
  const color =
    value === "active"
      ? "bg-tint-green text-tint-green-ink"
      : value === "suspended"
        ? "bg-danger/15 text-danger"
        : "bg-tint-gold text-tint-gold-ink";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${color}`}
    >
      {titleCase(value)}
    </span>
  );
}

export function EditUser({
  user,
  data,
  superAdmin,
  onClose,
  onSaved,
  sectionAccess,
  directorScope = null,
}: {
  user: UserProfile;
  data: Data;
  superAdmin: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** The Section access editor, shown as a second tab when the viewer may manage sections. */
  sectionAccess?: ReactNode;
  /** What this employee oversees when they are a Director (list_director_scopes); null otherwise. */
  directorScope?: DirectorScope | null;
}) {
  const { access } = useAuth();
  // Who chooses franchises has its own right (0676), and sees every store themselves.
  const canSetUpDirectors = mayChooseFranchises(access, superAdmin) && data.scope?.companyScope === true;
  const wasDirector = directorScope !== null;
  // Their own store and nothing else is "no franchise access".
  const ownStoreOnly = directorScope !== null && !directorScope.franchiseGroupIds.length && directorScope.branchIds.length === 1 && directorScope.branchIds[0] === user.branch_id;
  const [franchiseOn, setFranchiseOn] = useState(wasDirector && !ownStoreOnly);
  const [scopeDraft, setScopeDraft] = useState<DirectorScope>(ownStoreOnly ? EMPTY_DIRECTOR_SCOPE : directorScope ?? EMPTY_DIRECTOR_SCOPE);
  const oldCrmRole = user.user_role === "crm" && !data.departments.some((item) => item.id === user.department_id && (item.is_crm ?? /crm/i.test(item.name)));
  const customRoles = data.customRoles?.roles ?? [];
  const customBefore = customRoles.find((role) => role.id === data.customRoles?.people[user.id]);
  const initialRole: RoleChoice = customBefore ? `custom:${customBefore.id}` : wasDirector ? DIRECTOR_CHOICE : user.user_role;
  const [editorTab, setEditorTab] = useState<"details" | "access">("details");
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectEditorTab = useBackTab<"details" | "access">("employee-editor", editorTab, setEditorTab, ["details", "access"]);
  const canDelete = hasPermission(access, "users.delete");
  const canReassign = hasPermission(access, "tasks.view_all");
  const openReassign = () => {
    pushPage(`/task-templates?tab=tasks&user=${encodeURIComponent(user.id)}&reassign=1`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    onClose();
  };
  const canManage = hasPermission(access, "users.manage") || hasPermission(access, "users.manage_scoped");
  // An older row may hold only the whole name: its first word is the first name, the rest the last name (0666).
  const [names] = useState(() => {
    const [first = "", ...rest] = user.employee_name.trim().split(/\s+/);
    return { first_name: user.first_name ?? first, last_name: user.first_name ? user.last_name ?? "" : rest.join(" "), username: user.username ?? "" };
  });
  const [draft, setDraft] = useState({
    ...names,
    employee_code: user.employee_code,
    branch_id: user.branch_id,
    department_id: user.department_id,
    designation_id: user.designation_id ?? "",
    buddy_id: user.buddy_id ?? "",
    secondary_buddy_id: user.secondary_buddy_id ?? "",
    /** The main one first. */
    managers: user.reports_to_user_id ? [user.reports_to_user_id, ...(user.more_manager_ids ?? [])] : [],
    account_status: user.account_status,
    user_role: initialRole,
    personal_mobile: user.personal_mobile ?? "",
    official_mobile: user.official_mobile ?? "",
    official_email: user.official_email ?? "",
    personal_email: user.personal_email ?? "",
    week_off: user.week_off.map((day) => day.toLowerCase()),
  });
  const numbersPart = useFeature("users.numbers");
  const isDirector = draft.user_role === DIRECTOR_CHOICE;
  const looksLikeDirector = directorLike(data, draft.designation_id, draft.department_id);
  // Super Admin changes any role; an Admin may only turn a Director into an Admin. Others see the current role.
  const roleOptions: RoleChoice[] = superAdmin
    // Someone with the stored role crm keeps it on a save; it reads Staff. Outside the CRM department it is an old choice that can be set to Staff.
    ? roleChoices(user.user_role === "crm" ? USER_ROLES.filter((role) => role !== "staff" || oldCrmRole) : GIVEN_ROLES, canSetUpDirectors || wasDirector)
    : wasDirector && canSetUpDirectors ? ["admin", DIRECTOR_CHOICE] : [initialRole];
  const customOptions = superAdmin ? customRoles : customBefore ? [customBefore] : [];
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const activeProfiles = data.profiles.filter(
    (profile) => profile.id !== user.id && profile.account_status === "active",
  );
  const buddyProfiles = eligibleBuddies(
    data.profiles,
    {
      branchId: draft.branch_id,
      departmentId: draft.department_id,
      excludedId: user.id,
    },
  );
  const departments = data.departments.filter(
    (department) =>
      !department.branch_id || department.branch_id === draft.branch_id,
  );
  // A franchise change is the separate, audited transfer (Franchises panel); here
  // the store list stays inside the employee's current franchise.
  const currentFranchiseId = data.branches.find((item) => item.id === user.branch_id)?.franchise_group_id ?? null;
  const currentFranchiseName = data.franchises?.find((item) => item.id === currentFranchiseId)?.name ?? null;
  const editableBranches = currentFranchiseId
    ? data.branches.filter((item) => item.franchise_group_id === currentFranchiseId)
    : data.branches;
  const set = <K extends keyof typeof draft>(
    key: K,
    value: (typeof draft)[K],
  ) => setDraft((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canManage) return;
    if (
      !draft.first_name.trim() ||
      !draft.employee_code.trim() ||
      (draft.personal_mobile.trim() &&
        !PHONE_PATTERN.test(draft.personal_mobile.trim()))
    ) {
      setError(
        "First name and employee code are required; provide a valid mobile number if one is entered.",
      );
      return;
    }
    if (draft.username.trim() !== names.username && !/^[a-z0-9]{2,80}$/.test(draft.username.trim())) {
      setError("Use 2 to 80 small letters and numbers for the login name, without spaces or symbols.");
      return;
    }
    if (draft.official_mobile.trim() !== (user.official_mobile ?? "") && draft.official_mobile.trim() && !PHONE_PATTERN.test(draft.official_mobile.trim())) {
      setError("Enter a valid official mobile or leave it empty.");
      return;
    }
    if (isDirector && canSetUpDirectors && franchiseOn && directorScopeIsEmpty(scopeDraft)) {
      setError("Tick at least one franchise or store, or switch Franchise access off.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { week_off, user_role, account_status, official_email, personal_email, first_name, last_name, username, managers, ...rest } = draft;
      const more = managers.slice(1);
      // The other managers are sent only when they changed, so everything else still saves before migration 0674 is applied.
      const details = { ...rest, reports_to_user_id: managers[0] ?? "", ...(more.join() === (user.more_manager_ids ?? []).join() ? {} : { more_manager_ids: more }) };
      // Only a changed email is sent, so everything else still saves before migration 0622 is applied.
      const emails = { ...(official_email.trim() === (user.official_email ?? "") ? {} : { official_email }), ...(personal_email.trim() === (user.personal_email ?? "") ? {} : { personal_email }) };
      // Only what was changed: the names and, for a Super Admin, the login name.
      const identity = Object.fromEntries(Object.entries({ first_name, last_name, username }).flatMap(([key, value]) => value.trim() === names[key as keyof typeof names] ? [] : [[key, value.trim()]]));
      const profileChanges = { ...details, ...emails };
      const accountChange = account_status === user.account_status ? {} : { account_status };
      if (user_role === DIRECTOR_CHOICE) {
        // The Director contract first: it sets the Admin role and what they see. Then the same details as for anyone else.
        const next = franchiseOn ? scopeDraft : { franchiseGroupIds: [], branchIds: [draft.branch_id] };
        const same = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((id) => right.includes(id));
        const changed = !directorScope || !same(next.franchiseGroupIds, directorScope.franchiseGroupIds) || !same(next.branchIds, directorScope.branchIds);
        if (canSetUpDirectors && changed) await saveDirector(user.id, next, null, wasDirector ? "Changed in Users" : "Made Director in Users");
        const { error: rpcError } = await supabase.rpc("update_user_profile_with_audit", {
          p_profile_id: user.id,
          p_changes: { ...identity, ...profileChanges, ...accountChange, ...(superAdmin ? { week_off } : {}) } as Json,
        });
        if (rpcError) throw rpcError;
      } else {
        // A custom role is given after the details; it sets the system role it works like by itself.
        const customNext = customIdOf(user_role);
        const roleChange = user_role === initialRole || customNext || user_role === user.user_role ? {} : { user_role };
        const { error: rpcError } = await supabase.rpc(
          "update_user_profile_with_audit",
          {
            p_profile_id: user.id,
            p_changes: (superAdmin
              ? { ...identity, ...profileChanges, ...roleChange, ...accountChange, week_off }
              : { ...identity, ...profileChanges, ...roleChange, ...accountChange }) as Json,
          },
        );
        if (rpcError) throw rpcError;
        // A Director made Admin sees every franchise again. Another role ends Director scope on the server.
        if (wasDirector && user_role === "admin") await endDirector(user.id, "Changed to Admin in Users");
        if (customNext !== (customBefore?.id ?? null)) await setUserCustomRole(user.id, customNext);
      }
      await onSaved();
      onClose();
    } catch (caught) {
      setError(await edgeFunctionErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (
      !canDelete ||
      !window.confirm(
        `Delete ${user.employee_name}? Their login stops working, their personal details are wiped and they disappear from Users. Tasks, forms and CRM records they worked on stay, shown as "Removed employee". Use "Reassign tasks" first if someone should continue their open work. This cannot be undone.`,
      )
    )
      return;
    setSaving(true);
    setError(null);
    try {
      await refreshSessionForSensitiveAction();
      const { error: invokeError } = await supabase.functions.invoke(
        "delete-user",
        { body: { profile_id: user.id } },
      );
      if (invokeError) throw invokeError;
      await onSaved();
      onClose();
    } catch (caught) {
      setError(await edgeFunctionErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const resetPassword = async () => {
    if (!superAdmin) return;
    const validationError = validateAdminSetPassword(newPassword, confirmPassword);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!window.confirm(`Set the new password for ${user.employee_name}? Their current password will stop working.`)) return;
    setSaving(true);
    setError(null);
    try {
      await refreshSessionForSensitiveAction();
      const { data: result, error: invokeError } = await supabase.functions.invoke<{ success?: boolean }>(
        "reset-user-password",
        { body: { profile_id: user.id, password: newPassword } },
      );
      if (invokeError) throw invokeError;
      if (!result?.success) throw new Error("The password was not updated.");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordUpdated(true);
    } catch (caught) {
      setError(await edgeFunctionErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} title={`Edit ${user.employee_name}`} wide>
      {sectionAccess ? <div aria-label="Employee editor" className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-task-border bg-task-muted p-1 sm:inline-grid" role="tablist">
        {([["details", "Employee details"], ["access", "Section access"]] as const).map(([key, label]) => <button aria-controls={`employee-editor-${key}`} aria-selected={editorTab === key} className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition ${editorTab === key ? "bg-task-bg text-task-text shadow-sm ring-1 ring-gold/40" : "text-task-text-muted hover:text-task-text"}`} id={`employee-editor-tab-${key}`} key={key} onClick={() => selectEditorTab(key)} role="tab" type="button">{label}</button>)}
      </div> : null}
      {sectionAccess && editorTab === "access" ? <div aria-labelledby="employee-editor-tab-access" id="employee-editor-access" role="tabpanel">{sectionAccess}</div> : null}
      <form className={editorTab === "access" && sectionAccess ? "hidden" : "space-y-5"} id="employee-editor-details" onSubmit={submit}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <div className="flex items-center gap-4 pb-4"><PersonAvatar id={user.id} name={user.employee_name} size={72} viewable />
          <dl className="grid min-w-0 flex-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">{([["Sign-in email", user.email], ["In JewelOS since", dateOnly(user.created_at)], ["Last changed", dateOnly(user.updated_at)]] as const).map(([label, value]) => <div className="flex min-w-0 gap-2" key={label}><dt className="shrink-0 text-task-text-muted">{label}</dt><dd className="min-w-0 break-all font-medium text-task-text">{value || "—"}</dd></div>)}</dl>
        </div>
        <fieldset className="contents" disabled={!canManage}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* The names, then the same fields in the same order as Add user. */}
          <Field label="First name">
            <input className="field" onChange={(event) => set("first_name", event.target.value)} value={draft.first_name} />
          </Field>
          <Field label="Last name">
            <input className="field" onChange={(event) => set("last_name", event.target.value)} value={draft.last_name} />
          </Field>
          <Field label="Login name">
            <input autoCapitalize="none" autoComplete="off" className="field" disabled={!superAdmin} onChange={(event) => set("username", event.target.value.toLowerCase())} spellCheck={false} value={draft.username} />
          </Field>
          <Field label="Employee code">
            <input
              className="field"
              inputMode="numeric"
              value={draft.employee_code}
              onChange={(event) => set("employee_code", event.target.value)}
            />
          </Field>
          <>
          {currentFranchiseName ? (
            <Field label="Franchise">
              <input className="field" disabled value={currentFranchiseName} />
            </Field>
          ) : null}
          <Field label="Branch">
            <select
              className="field"
              value={draft.branch_id}
              onChange={(event) => {
                set("branch_id", event.target.value);
                set("department_id", "");
                set("buddy_id", "");
                set("secondary_buddy_id", "");
                set("managers", []);
              }}
            >
              {editableBranches.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Department">
            <select
              className="field"
              value={draft.department_id}
              onChange={(event) => {
                set("department_id", event.target.value);
                set("buddy_id", "");
                set("secondary_buddy_id", "");
              }}
            >
              {departments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Designation">
            <select
              className="field"
              value={draft.designation_id}
              onChange={(event) => {
                set("designation_id", event.target.value);
                set("buddy_id", "");
                set("secondary_buddy_id", "");
              }}
            >
              <option value="">None</option>
              {data.dropdowns
                .filter(
                  (item) =>
                    item.master_type === "designation" && item.is_active,
                )
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
            </select>
          </Field>
          </>
          <Field label="Personal phone number">
            <input className="field" onChange={(event) => set("personal_mobile", event.target.value)} type="tel" value={draft.personal_mobile} />
          </Field>
          <Field label="Official phone number">
            <input className="field" onChange={(event) => set("official_mobile", event.target.value)} type="tel" value={draft.official_mobile} />
          </Field>
          <Field label="Personal email">
            <input className="field" onChange={(event) => set("personal_email", event.target.value)} type="email" value={draft.personal_email} />
          </Field>
          <Field label="Official email">
            <input className="field" onChange={(event) => set("official_email", event.target.value)} type="email" value={draft.official_email} />
          </Field>
          <>
          <ManagersPicker onChange={(next) => set("managers", next)} people={activeProfiles} value={draft.managers} />
          <Field label="Primary buddy">
            <select
              className="field"
              value={draft.buddy_id}
              onChange={(event) => set("buddy_id", event.target.value)}
            >
              <option value="">No primary buddy</option>
              {buddyProfiles
                .filter((item) => item.id !== draft.secondary_buddy_id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employee_name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Secondary buddy">
            <select
              className="field"
              value={draft.secondary_buddy_id}
              onChange={(event) =>
                set("secondary_buddy_id", event.target.value)
              }
            >
              <option value="">No secondary buddy</option>
              {buddyProfiles
                .filter((item) => item.id !== draft.buddy_id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employee_name}
                  </option>
                ))}
            </select>
            <p className="mt-1 text-xs text-soft-grey">
              Fallback order: primary, secondary, then reporting manager.
            </p>
          </Field>
          </>
          <Field label="System role">
            <select
              className="field"
              disabled={!superAdmin && !(canSetUpDirectors && wasDirector)}
              value={draft.user_role}
              onChange={(event) => {
                const next = toRoleChoice(event.target.value);
                if (next) set("user_role", next);
              }}
            >
              {customOptions.length ? <optgroup label="Your roles">{customOptions.map((role) => <option key={role.id} value={`custom:${role.id}`}>{role.name}</option>)}</optgroup> : null}
              {roleOptions.filter((role) => !customIdOf(role)).map((role) => (
                  <option key={role} value={role}>
                    {role === "crm" && oldCrmRole ? "CRM (old role)" : roleChoiceLabel(role)}
                  </option>
                ))}
            </select>
          </Field>
          {canSetUpDirectors && (isDirector || (superAdmin && looksLikeDirector && draft.user_role !== "super_admin")) ? <FranchiseAccess branches={data.branches} director={isDirector} franchises={data.franchises ?? []} on={isDirector && franchiseOn}
            onChange={setScopeDraft} onToggle={(on) => { setFranchiseOn(on); if (on) set("user_role", DIRECTOR_CHOICE); }} store={data.branches.find((item) => item.id === draft.branch_id)?.name ?? null} value={scopeDraft} /> : null}
          {superAdmin ? (
            <WeekOffPicker onChange={(next) => set("week_off", next)} value={draft.week_off} />
          ) : null}
          <Field label="Account status">
            <select
              className="field"
              value={draft.account_status}
              onChange={(event) =>
                set("account_status", event.target.value as AccountStatus)
              }
            >
              {/* Users offers only Active and Inactive. An older Invited or
                  Suspended account keeps its value listed until it is changed. */}
              {EDITABLE_ACCOUNT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {titleCase(status)}
                </option>
              ))}
              {(EDITABLE_ACCOUNT_STATUSES as readonly string[]).includes(user.account_status) || user.account_status === "left" ? null : (
                <option value={user.account_status}>{titleCase(user.account_status)} (old status)</option>
              )}
            </select>
          </Field>
        </div>
        </fieldset>
        {numbersPart ? <PersonNumbers canAdd={canManage} lists={{ people: data.profiles, departments: data.departments, designations: data.dropdowns.filter((item) => item.master_type === "designation"), branches: data.branches }} person={user} /> : null}
          {superAdmin ? (
            <div className="grid gap-3 rounded-lg border border-gold/20 p-3 sm:grid-cols-2 [&>p]:sm:col-span-2">
              <p className="text-sm font-semibold text-gold-secondary">Set login password</p>
              <p className="text-xs text-soft-grey">
                Enter the {ADMIN_SET_PASSWORD_LENGTH}-character password this employee will use. It is sent only to Supabase Auth and is never stored or displayed by JewelOS.
              </p>
              {passwordUpdated ? <Notice tone="success">Password updated. The employee can now sign in with their login name or email and this password.</Notice> : null}
              <Field label="New password">
                <input autoComplete="new-password" className="field" maxLength={ADMIN_SET_PASSWORD_LENGTH} minLength={ADMIN_SET_PASSWORD_LENGTH} onChange={(event) => setNewPassword(event.target.value)} type="password" value={newPassword} />
              </Field>
              <Field label="Confirm new password">
                <input autoComplete="new-password" className="field" maxLength={ADMIN_SET_PASSWORD_LENGTH} minLength={ADMIN_SET_PASSWORD_LENGTH} onChange={(event) => setConfirmPassword(event.target.value)} type="password" value={confirmPassword} />
              </Field>
              <Button disabled={saving || !newPassword || !confirmPassword} type="button" variant="secondary" onClick={() => void resetPassword()}>
                <KeyRound className="h-4 w-4" /> Set password
              </Button>
            </div>
          ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {canReassign ? (
              <Button disabled={saving} type="button" variant="secondary" onClick={openReassign}>
                <ArrowRightLeft className="h-4 w-4" />
                Reassign tasks
              </Button>
            ) : null}
            {canDelete ? (
              <Button
                disabled={saving}
                type="button"
                variant="danger"
                onClick={remove}
              >
                <Trash2 className="h-4 w-4" />
                Delete user
              </Button>
            ) : null}
          </div>
          <div className="flex gap-3">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {canManage ? <Button disabled={saving} type="submit">
              {saving ? "Saving..." : "Save user"}
            </Button> : null}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function AddUserForm({
  data,
  role,
  onClose,
  onDone,
}: {
  data: Data;
  role: UserRole;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    branch_id: "",
    personal_mobile: "",
    official_mobile: "",
    personal_email: "",
    official_email: "",
    department_id: "",
    designation_id: "",
    buddy_id: "",
    secondary_buddy_id: "",
    reports_to_user_id: "",
    more_managers: [] as string[],
    week_off: [] as string[],
    user_role: "staff" as RoleChoice,
    initial_password: "",
    confirm_password: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false);
  const { access } = useAuth();
  // Scoped managers (users.manage_scoped only) create ordinary employees; the server refuses administrators.
  const fullUserManagement = hasPermission(access, "users.manage");
  // Only somebody who sees every store creates Admins; making Directors has its own right (0676).
  const companyUserManagement = fullUserManagement && data.scope?.companyScope === true;
  const canSetUpDirectors = companyUserManagement && mayChooseFranchises(access, role === "super_admin");
  const [directorScope, setDirectorScope] = useState<DirectorScope>(EMPTY_DIRECTOR_SCOPE);
  const [franchiseOn, setFranchiseOn] = useState(true);
  const isDirector = form.user_role === DIRECTOR_CHOICE;
  // Only roles this person may give: the server checks it again.
  const customRoles = (data.customRoles?.roles ?? []).filter((item) => item.canGive);
  const customRole = customRoles.find((item) => item.id === customIdOf(form.user_role));
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); }, [error]);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const departments = data.departments.filter(
    (item) => !item.branch_id || item.branch_id === form.branch_id,
  );
  const location = useMemo(
    () => userFormLocationChoices(data.branches, data.franchises ?? [], data.scope ?? null),
    [data.branches, data.franchises, data.scope],
  );
  const showFranchise = (data.franchises?.length ?? 0) > 0;
  const initialFranchise = location.lockedFranchiseId !== undefined
    ? location.lockedFranchiseId
    : location.franchises.length === 1 ? location.franchises[0]!.id : undefined;
  const [franchiseKey, setFranchiseKey] = useState<string>(
    initialFranchise === undefined ? "" : initialFranchise ?? UNMAPPED,
  );
  const stores = useMemo(
    () => (showFranchise && franchiseKey ? location.storesOf(franchiseKey === UNMAPPED ? null : franchiseKey) : []),
    [showFranchise, franchiseKey, location],
  );
  // One store in the chosen franchise (for example a Store Manager's own store) is chosen for them.
  useEffect(() => {
    if (showFranchise && stores.length === 1 && form.branch_id !== stores[0]!.id) {
      setForm((current) => ({ ...current, branch_id: stores[0]!.id, department_id: "", buddy_id: "", secondary_buddy_id: "", reports_to_user_id: "", more_managers: [] }));
    }
  }, [showFranchise, stores, form.branch_id]);
  const chooseFranchise = (value: string) => {
    setFranchiseKey(value);
    setForm((current) => ({ ...current, branch_id: "", department_id: "", buddy_id: "", secondary_buddy_id: "", reports_to_user_id: "", more_managers: [] }));
  };
  const buddies = eligibleBuddies(data.profiles, {
    branchId: form.branch_id,
    departmentId: form.department_id,
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (isDirector && franchiseOn && directorScopeIsEmpty(directorScope)) {
      setError("Tick at least one franchise or store, or switch Franchise access off.");
      return;
    }
    if (
      !form.first_name.trim() ||
      !form.personal_email.trim() ||
      !form.branch_id ||
      !form.department_id
    ) {
      setError(
        "First name, branch, personal email, and department are required.",
      );
      return;
    }
    const passwordError = validateAdminSetPassword(
      form.initial_password,
      form.confirm_password,
    );
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (
      (form.personal_mobile && !PHONE_PATTERN.test(form.personal_mobile)) ||
      (form.official_mobile && !PHONE_PATTERN.test(form.official_mobile))
    ) {
      setError("Enter valid phone numbers or leave them blank.");
      return;
    }
    setSaving(true);
    try {
      await refreshSessionForSensitiveAction();
      const { data: result, error: invokeError } =
        await supabase.functions.invoke<{ already_exists?: boolean; user_profile_id?: string }>("invite-user", {
          // A Director's department, designation and people follow in a second step: the account comes with none.
          body: isDirector
            ? { ...form, more_managers: undefined, department_id: "", designation_id: "", buddy_id: "", secondary_buddy_id: "", reports_to_user_id: "",
              director_franchise_ids: franchiseOn ? directorScope.franchiseGroupIds : [], director_branch_ids: franchiseOn ? directorScope.branchIds : [form.branch_id] }
            : { ...form, more_managers: undefined, user_role: customRole?.baseRole ?? form.user_role },
        });
      if (invokeError) throw invokeError;
      if ((isDirector || form.more_managers.length) && result?.user_profile_id && !result.already_exists) {
        const rest = isDirector ? { branch_id: form.branch_id, department_id: form.department_id, designation_id: form.designation_id, buddy_id: form.buddy_id, secondary_buddy_id: form.secondary_buddy_id, reports_to_user_id: form.reports_to_user_id } : {};
        const { error: moreError } = await supabase.rpc("update_user_profile_with_audit", { p_profile_id: result.user_profile_id, p_changes: { ...rest, ...(form.more_managers.length ? { more_manager_ids: form.more_managers } : {}) } });
        if (moreError) { await onDone(); setCreated(true); setError(isDirector ? `The Director was created, but their department and designation were not saved: ${moreError.message}. Set them in Edit user.` : `The user was created, but reports only to the first person: ${moreError.message}`); return; }
      }
      if (customRole && result?.user_profile_id && !result.already_exists) {
        try { await setUserCustomRole(result.user_profile_id, customRole.id); }
        catch (cause) {
          await onDone(); setCreated(true);
          setError(`The user was created as ${roleTitle(customRole.baseRole)}, but the role ${customRole.name} was not given: ${await edgeFunctionErrorMessage(cause)}`);
          return;
        }
      }
      await onDone();
      if (result?.already_exists)
        setError("A user with this login email already exists.");
      else setCreated(true);
    } catch (caught) {
      setError(await edgeFunctionErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal onClose={onClose} title="Add user" wide>
      <form className="space-y-4" onSubmit={submit}
        onInvalidCapture={(event) => {
          event.preventDefault();
          const controls = [...event.currentTarget.elements].filter((control): control is HTMLInputElement | HTMLSelectElement =>
            (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) && control.willValidate && !control.validity.valid);
          const labels = controls.map((control) => control.labels?.[0]?.querySelector(".label")?.textContent?.trim() ?? control.labels?.[0]?.textContent?.trim() ?? "Field");
          controls.forEach((control) => {
            control.setAttribute("aria-invalid", "true");
            control.style.setProperty("border-color", "rgb(var(--color-danger))");
          });
          setError(`Complete the required fields: ${labels.join(", ")}. Check any invalid values shown in red.`);
          controls[0]?.focus({ preventScroll: true });
          controls[0]?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        }}
        onInput={(event) => {
          const control = event.target;
          if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
            control.removeAttribute("aria-invalid");
            control.style.removeProperty("border-color");
          }
        }}>
        {error ? <div ref={errorRef} role="alert"><Notice tone="danger">{error}</Notice></div> : null}
        {created ? <Notice tone="success">User created and activated. They can sign in with their username and the password you set.</Notice> : null}
        <p className="text-sm text-soft-grey">
          Employee code is generated automatically. Personal email is kept as
          contact information; sign-in uses the generated username or work email. Buddy choices are restricted to active users in the same
          branch and department at the same or lower hierarchy.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Where they work comes first: Franchise, Store, Department, Designation. */}
          {showFranchise ? (
            <Field label="Franchise / location">
              <select
                className="field"
                disabled={location.lockedFranchiseId !== undefined}
                required
                value={franchiseKey}
                onChange={(event) => chooseFranchise(event.target.value)}
              >
                <option value="">Select</option>
                {location.franchises.map((item) => (
                  <option key={item.id ?? UNMAPPED} value={item.id ?? UNMAPPED}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label={showFranchise ? "Store / branch" : "Branch"}>
            <select
              className="field"
              disabled={showFranchise && !franchiseKey}
              required
              value={form.branch_id}
              onChange={(event) => {
                set("branch_id", event.target.value);
                set("department_id", "");
                set("buddy_id", "");
                set("secondary_buddy_id", "");
                set("reports_to_user_id", "");
                set("more_managers", []);
              }}
            >
              <option value="">{showFranchise && !franchiseKey ? "Choose a franchise first" : "Select"}</option>
              {(showFranchise ? stores : data.branches).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <>
          <Field label="Department">
            <select
              className="field"
              required
              value={form.department_id}
              onChange={(event) => {
                set("department_id", event.target.value);
                set("buddy_id", "");
                set("secondary_buddy_id", "");
              }}
            >
              <option value="">Select</option>
              {departments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Designation">
            <select
              className="field"
              value={form.designation_id}
              onChange={(event) => {
                set("designation_id", event.target.value);
                set("buddy_id", "");
                set("secondary_buddy_id", "");
              }}
            >
              <option value="">None</option>
              {data.dropdowns
                .filter(
                  (item) =>
                    item.master_type === "designation" && item.is_active,
                )
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
            </select>
          </Field>
          </>
          <Field label="First name">
            <input
              className="field"
              required
              value={form.first_name}
              onChange={(event) => set("first_name", event.target.value)}
            />
          </Field>
          <Field label="Last name">
            <input
              className="field"
              value={form.last_name}
              onChange={(event) => set("last_name", event.target.value)}
            />
          </Field>
          <Field label="Personal phone number">
            <input
              className="field"
              type="tel"
              value={form.personal_mobile}
              onChange={(event) => set("personal_mobile", event.target.value)}
            />
          </Field>
          <Field label="Official phone number">
            <input
              className="field"
              type="tel"
              value={form.official_mobile}
              onChange={(event) => set("official_mobile", event.target.value)}
            />
          </Field>
          <Field label="Personal email">
            <input
              className="field"
              required
              type="email"
              value={form.personal_email}
              onChange={(event) => set("personal_email", event.target.value)}
            />
          </Field>
          <Field label="Official email">
            <input
              className="field"
              type="email"
              value={form.official_email}
              onChange={(event) => set("official_email", event.target.value)}
            />
          </Field>
          <>
          <ManagersPicker onChange={(next) => setForm((current) => ({ ...current, reports_to_user_id: next[0] ?? "", more_managers: next.slice(1) }))} people={data.profiles.filter((item) => item.account_status === "active")} value={form.reports_to_user_id ? [form.reports_to_user_id, ...form.more_managers] : []} />
          <Field label="Primary buddy">
            <select
              className="field"
              disabled={!form.department_id}
              value={form.buddy_id}
              onChange={(event) => set("buddy_id", event.target.value)}
            >
              <option value="">
                {form.department_id
                  ? "No primary buddy"
                  : "Choose a department first"}
              </option>
              {buddies
                .filter((item) => item.id !== form.secondary_buddy_id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employee_name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Secondary buddy">
            <select
              className="field"
              disabled={!form.department_id}
              value={form.secondary_buddy_id}
              onChange={(event) =>
                set("secondary_buddy_id", event.target.value)
              }
            >
              <option value="">
                {form.department_id
                  ? "No secondary buddy"
                  : "Choose a department first"}
              </option>
              {buddies
                .filter((item) => item.id !== form.buddy_id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employee_name}
                  </option>
                ))}
            </select>
            <p className="mt-1 text-xs text-soft-grey">
              Fallback order: primary, secondary, then reporting manager.
            </p>
          </Field>
          </>
          <Field label="System role">
            <select
              className="field"
              value={form.user_role}
              onChange={(event) => {
                const next = toRoleChoice(event.target.value);
                if (!next) return;
                set("user_role", next);
                set("buddy_id", "");
                set("secondary_buddy_id", "");
              }}
            >
              {customRoles.length ? <optgroup label="Your roles">{customRoles.map((item) => <option key={item.id} value={`custom:${item.id}`}>{item.name}</option>)}</optgroup> : null}
              {roleChoices(
                role === "super_admin"
                  ? GIVEN_ROLES
                  : GIVEN_ROLES.filter((item) => item !== "super_admin" && (companyUserManagement || item !== "admin")),
                canSetUpDirectors,
              ).map((item) => (
                <option key={item} value={item}>
                  {roleChoiceLabel(item)}
                </option>
              ))}
            </select>
          </Field>
          {canSetUpDirectors && (isDirector || (directorLike(data, form.designation_id, form.department_id) && form.user_role !== "super_admin")) ? <FranchiseAccess branches={data.branches} director={isDirector} franchises={data.franchises ?? []} on={isDirector && franchiseOn}
            onChange={setDirectorScope} onToggle={(on) => { setFranchiseOn(on); if (on) set("user_role", DIRECTOR_CHOICE); }} store={data.branches.find((item) => item.id === form.branch_id)?.name ?? null} value={directorScope} /> : null}
          <Field label="Set login password">
            <input autoComplete="new-password" className="field" maxLength={ADMIN_SET_PASSWORD_LENGTH} minLength={ADMIN_SET_PASSWORD_LENGTH} onChange={(event) => set("initial_password", event.target.value)} required type="password" value={form.initial_password} />
          </Field>
          <Field label="Confirm login password">
            <input autoComplete="new-password" className="field" maxLength={ADMIN_SET_PASSWORD_LENGTH} minLength={ADMIN_SET_PASSWORD_LENGTH} onChange={(event) => set("confirm_password", event.target.value)} required type="password" value={form.confirm_password} />
          </Field>
        </div>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || created} type="submit">
            {saving ? "Creating…" : "Create user"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const managerNames = (user: UserProfile, people: readonly UserProfile[]) => [user.reports_to_user_id, ...(user.more_manager_ids ?? [])].flatMap((id) => people.find((item) => item.id === id)?.employee_name ?? []).join(", ") || "—";

function Organization({ profiles }: { profiles: UserProfile[] }) {
  const byManager = useMemo(
    () =>
      new Map<string, UserProfile[]>(
        profiles.reduce((map, profile) => {
          const key = profile.reports_to_user_id ?? "root";
          map.set(key, [...(map.get(key) ?? []), profile]);
          return map;
        }, new Map<string, UserProfile[]>()),
      ),
    [profiles],
  );
  const Tree = ({ parent, depth = 0 }: { parent: string; depth?: number }) => (
    <>
      {(byManager.get(parent) ?? []).map((user) => (
        <div
          className="mt-3"
          key={user.id}
          style={{ marginLeft: `${depth * 20}px` }}
        >
          <div className="glass-card flex items-center gap-3 rounded-xl p-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gold font-semibold text-on-gold">
              {initials(user.employee_name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-white">
                {user.employee_name}
              </p>
              <p className="text-xs text-soft-grey">
                {roleTitle(user.user_role)}
              </p>
            </div>
            <Status value={user.account_status} />
          </div>
          <Tree parent={user.id} depth={depth + 1} />
        </div>
      ))}
    </>
  );
  return (
    <div className="rounded-xl border border-gold/15 p-4">
      <Tree parent="root" />
      {profiles.length > 0 && (byManager.get("root") ?? []).length === 0 ? (
        <p className="text-soft-grey">
          No root profile is available in this filtered hierarchy.
        </p>
      ) : null}
    </div>
  );
}

export function UserManagementPage() {
  const { access, profile: caller } = useAuth();
  const [data, setData] = useState<Data>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [view, setView] = useState<"list" | "organization">("list");
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [inviting, setInviting] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    const [profiles, branches, departments, dropdowns] = await Promise.all([
      supabase.from("user_profiles").select("*").is("removed_at", null).order("employee_name"),
      supabase.from("branches").select("*").order("name"),
      supabase.from("departments").select("*").order("name"),
      supabase.from("dropdown_masters").select("*").order("sort_order"),
    ]);
    const first = [
      profiles.error,
      branches.error,
      departments.error,
      dropdowns.error,
    ].find(Boolean);
    if (first) setError(first.message);
    else
      setData({
        profiles: profiles.data ?? [],
        branches: branches.data ?? [],
        departments: departments.data ?? [],
        dropdowns: dropdowns.data ?? [],
      });
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const users = useMemo(
    () =>
      data.profiles.filter(
        (user) =>
          (!search ||
            `${user.employee_name} ${user.employee_code} ${user.email}`
              .toLowerCase()
              .includes(search.toLowerCase())) &&
          (!status || user.account_status === status) &&
          (!branchFilter || user.branch_id === branchFilter) &&
          (!departmentFilter || user.department_id === departmentFilter),
      ),
    [data.profiles, search, status, branchFilter, departmentFilter],
  );
  if (!caller) return null;
  const canEdit = hasPermission(access, "users.manage");
  const InviteUser = AddUserForm;
  return (
    <section>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-tint-gold p-2.5 text-tint-gold-ink">
            <UserCog className="h-5 w-5" />
          </span>
          <div>
            <PageTitle>Team</PageTitle>
            <p className="text-sm text-soft-grey">
              {users.length} authorized profiles ·{" "}
              {users.filter((user) => user.account_status === "active").length}{" "}
              active
            </p>
          </div>
        </div>
        {canEdit ? (
          <Button onClick={() => setInviting(true)}>
            <Plus className="h-4 w-4" />
            Add user
          </Button>
        ) : null}
      </header>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {hasPermission(access, "organization.manage") ? <OrganizationManager data={{ branches: data.branches, departments: data.departments, people: data.profiles }} onChanged={load} /> : null}
      <div className="glass-card mb-4 grid gap-3 rounded-xl p-4 sm:grid-cols-2 lg:grid-cols-[1fr_160px_160px_160px_auto]">
        <label className="relative">
          <Search className="absolute left-3 top-3 h-4 w-4 text-soft-grey" />
          <input
            className="field pl-9"
            aria-label="Search users"
            placeholder="Search name, code, or email"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <select aria-label="Filter branch" className="field" onChange={(event) => { setBranchFilter(event.target.value); setDepartmentFilter(""); }} value={branchFilter}><option value="">All branches</option>{data.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>
        <select aria-label="Filter department" className="field" onChange={(event) => setDepartmentFilter(event.target.value)} value={departmentFilter}><option value="">All departments</option>{data.departments.filter((department) => !branchFilter || !department.branch_id || department.branch_id === branchFilter).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select>
        <select
          className="field"
          aria-label="Account status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">All statuses</option>
          {ACCOUNT_STATUSES.map((item) => (
            <option key={item} value={item}>
              {titleCase(item)}
            </option>
          ))}
        </select>
        <div className="flex rounded-lg border border-gold/20 p-1">
          <Button
            className="h-8 min-h-8 px-3 text-xs"
            variant={view === "list" ? "primary" : "ghost"}
            onClick={() => setView("list")}
          >
            List
          </Button>
          <Button
            className="h-8 min-h-8 px-3 text-xs"
            variant={view === "organization" ? "primary" : "ghost"}
            onClick={() => setView("organization")}
          >
            <Network className="h-3.5 w-3.5" />
            Chart
          </Button>
        </div>
      </div>
      {loading ? (
        <p className="py-12 text-center text-gold-secondary">Loading users…</p>
      ) : view === "organization" ? (
        <Organization profiles={users} />
      ) : (
        <>
        {/* A 920px table is unusable on a phone, so the same rows render as
            cards below the large breakpoint. */}
        <div className="grid gap-3 lg:hidden">
          {users.map((user) => (
            <article className="rounded-xl border border-gold/15 bg-charcoal p-4" key={user.id}>
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold font-semibold text-on-gold">{initials(user.employee_name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-white">{user.employee_name}</p>
                  <p className="text-xs text-soft-grey">{user.employee_code}</p>
                </div>
                {canEdit ? (
                  <Button aria-label={`Edit ${user.employee_name}`} className="size-11 shrink-0 p-0" onClick={() => setEditing(user)} variant="ghost">
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded bg-gold/10 px-2 py-1 text-xs text-gold-secondary">{roleTitle(user.user_role)}</span>
                <Status value={user.account_status} />
              </div>
              <dl className="mt-3 grid gap-1.5 border-t border-gold/10 pt-3 text-sm">
                {[
                  ["Mobile", user.personal_mobile ?? "—"],
                  ["Email", user.email],
                  ["Branch", data.branches.find((item) => item.id === user.branch_id)?.name ?? "—"],
                  ["Department", data.departments.find((item) => item.id === user.department_id)?.name ?? "—"],
                  ["Reports to", managerNames(user, data.profiles)],
                ].map(([label, value]) => (
                  <div className="flex justify-between gap-3" key={label}>
                    <dt className="shrink-0 text-xs text-soft-grey">{label}</dt>
                    <dd className="min-w-0 break-words text-right text-sm text-champagne">{value}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
          {users.length === 0 ? <p className="rounded-xl border border-gold/15 p-10 text-center text-soft-grey">No users match this view.</p> : null}
        </div>
        <div className="hidden overflow-x-auto rounded-xl border border-gold/15 lg:block">
          <table className="w-full min-w-[1120px] text-left text-sm">
            <thead className="border-b border-gold/15 bg-charcoal text-xs text-soft-grey">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Mobile</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Branch</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Reports to</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr
                  className="border-b border-gold/10 last:border-0"
                  key={user.id}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gold font-semibold text-on-gold">
                        {initials(user.employee_name)}
                      </span>
                      <div>
                        <p className="font-semibold text-white">
                          {user.employee_name}
                        </p>
                        <p className="text-xs text-soft-grey">
                          {user.employee_code}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-soft-grey">
                    {user.personal_mobile ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-soft-grey">{user.email}</td>
                  <td className="px-4 py-3 text-soft-grey">{data.branches.find((item) => item.id === user.branch_id)?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-soft-grey">{data.departments.find((item) => item.id === user.department_id)?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-soft-grey">
                    {managerNames(user, data.profiles)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-gold/10 px-2 py-1 text-xs text-gold-secondary">
                      {roleTitle(user.user_role)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Status value={user.account_status} />
                  </td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <Button
                        aria-label={`Edit ${user.employee_name}`}
                        className="h-9 min-h-9 w-9 p-0"
                        variant="ghost"
                        onClick={() => setEditing(user)}
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {users.length === 0 ? (
            <p className="p-10 text-center text-soft-grey">
              No users match this view.
            </p>
          ) : null}
        </div>
        </>
      )}
      {editing ? (
        <EditUser
          data={data}
          user={editing}
          superAdmin={access?.baseRole === "super_admin" && caller.user_role === "super_admin"}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      ) : null}
      {inviting ? (
        <InviteUser
          data={data}
          role={caller.user_role}
          onClose={() => setInviting(false)}
          onDone={load}
        />
      ) : null}
    </section>
  );
}
