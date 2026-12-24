export type EmploymentState = Readonly<{
  account_status: string | null;
  working_status: string | null;
}>;

/**
 * A former employee has left the business: the resignation workflow or a
 * roster reconciliation marked the account left. Their profile stays for task,
 * form, CRM and audit history, so directories hide it by default instead of
 * deleting it. Mirrors the sign-in gate, which blocks the same accounts.
 */
export function isFormerEmployee(profile: EmploymentState): boolean {
  return profile.account_status === "left" || profile.working_status === "resigned";
}

/** The shared administrative login does not represent a member of staff. */
export function isSharedAdminAccount(profile: { user_role: string; employee_name: string }): boolean {
  return profile.user_role === "super_admin" && profile.employee_name.trim().toUpperCase() === "SUPER ADMIN";
}

export function isActiveEmployee(profile: EmploymentState & { is_login_enabled: boolean | null }): boolean {
  return profile.account_status === "active" && profile.is_login_enabled === true
    && profile.working_status !== "inactive" && !isFormerEmployee(profile);
}
