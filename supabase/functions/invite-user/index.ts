import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { employeeLoginName } from "./loginName.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Content-Type": "application/json",
};

const USER_ROLES = new Set([
  "super_admin",
  "admin",
  "manager",
  "hr",
  "crm",
  "staff",
  "doer",
  "housekeeping",
]);

type InviteBody = {
  personal_email?: unknown;
  official_email?: unknown;
  first_name?: unknown;
  last_name?: unknown;
  branch_id?: unknown;
  department_id?: unknown;
  designation_id?: unknown;
  personal_mobile?: unknown;
  official_mobile?: unknown;
  week_off?: unknown;
  user_role?: unknown;
  buddy_id?: unknown;
  secondary_buddy_id?: unknown;
  reports_to_user_id?: unknown;
  initial_password?: unknown;
  /** Director only (migration 0397): the franchises and single stores they oversee. */
  director_franchise_ids?: unknown;
  director_branch_ids?: unknown;
};

/** "Director" is the Admin role limited to chosen franchises and stores (migration 0397). */
const DIRECTOR_ROLE = "director";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function idList(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== "string" || !UUID_PATTERN.test(item))) {
    throw new Error(`${field} must be a list of ids`);
  }
  return [...new Set(value as string[])];
}

const ADMIN_SET_PASSWORD_LENGTH = 6;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function profileSaveError(error: { code?: string; message?: string } | null): string {
  if (error?.code === "P0001" && error.message) return error.message;
  if (error?.code === "23514") {
    return "The selected buddy combination is not eligible for this employee.";
  }
  if (error?.code === "23503") {
    return "A selected branch, department, designation, or buddy is no longer available.";
  }
  if (error?.code === "42501") {
    return "You are not allowed to create this account with the selected role or buddy.";
  }
  if (error?.code === "23505") {
    return "An employee record with one of these identifiers already exists. Please try again.";
  }
  if (error?.message) {
    // Database function messages are authored validation messages or a
    // PostgREST capability error; return them instead of an opaque failure.
    return error.message.slice(0, 300);
  }
  return "The employee profile could not be saved. Please review the selected branch, department, designation, and buddies.";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { error: "Function secrets are not configured" });
  }

  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json(401, { error: "Authentication required" });

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await callerClient.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: "Invalid or expired session" });

  const { data: callerProfile, error: profileError } = await adminClient
    .from("user_profiles")
    .select("id,tenant_id,user_role,working_status,is_login_enabled")
    .eq("auth_user_id", userData.user.id)
    .maybeSingle();
  if (profileError) return json(500, { error: "Unable to verify inviter permissions" });
  if (!callerProfile) return json(403, { error: "Only users with user-management permission can invite users" });
  if (callerProfile.working_status === "resigned" || callerProfile.is_login_enabled === false) {
    return json(403, { error: "This account is not allowed to invite users" });
  }
  // Resolve access with the caller's own session so dashboard authority,
  // permission overrides, and Developer Mode apply exactly as they do in the app.
  const { data: callerAccessData, error: accessError } = await callerClient.rpc("get_my_access_context");
  const callerAccess = callerAccessData as { effective_role?: unknown; permissions?: Record<string, unknown> } | null;
  if (accessError || !callerAccess) return json(500, { error: "Unable to verify inviter permissions" });
  // users.manage_scoped holders may invite only inside their franchise or
  // stores; create_user_profile_with_coverage_and_audit enforces that scope.
  if (callerAccess.permissions?.["users.manage"] !== true && callerAccess.permissions?.["users.manage_scoped"] !== true) {
    return json(403, { error: "Only users with user-management permission can invite users" });
  }
  const { error: sectionError } = await callerClient.rpc("assert_module_enabled", { p_page: "users" });
  if (sectionError) return json(403, { error: "The Users section is currently unavailable" });

  let body: InviteBody;
  try {
    body = (await request.json()) as InviteBody;
  } catch {
    return json(400, { error: "Request body must be valid JSON" });
  }

  try {
    const personalEmail = requiredString(body.personal_email, "personal_email").toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalEmail)) throw new Error("personal email is invalid");
    const { data: existingProfile, error: existingProfileError } = await adminClient
      .from("user_profiles")
      .select("id")
      .eq("email", personalEmail)
      .maybeSingle();
    if (existingProfileError) return json(500, { error: "Unable to check the existing employee" });
    if (existingProfile) return json(200, { user_profile_id: existingProfile.id, already_exists: true });
    const userRole = requiredString(body.user_role, "user_role");
    const isDirector = userRole === DIRECTOR_ROLE;
    if (!isDirector && !USER_ROLES.has(userRole)) throw new Error("user_role is invalid");
    const directorFranchiseIds = isDirector ? idList(body.director_franchise_ids, "director_franchise_ids") : [];
    const directorBranchIds = isDirector ? idList(body.director_branch_ids, "director_branch_ids") : [];
    if (isDirector && directorFranchiseIds.length + directorBranchIds.length === 0) {
      throw new Error("Choose at least one franchise or store for this Director");
    }
    if (callerAccess.effective_role !== "super_admin" && userRole === "super_admin") {
      return json(403, { error: "Only a super_admin can create a super_admin" });
    }
    if (!Array.isArray(body.week_off) || body.week_off.some((day) => typeof day !== "string")) {
      throw new Error("week_off must be an array of strings");
    }
    const firstName = requiredString(body.first_name, "first_name");
    const lastName = optionalString(body.last_name);
    const username = employeeLoginName(firstName, lastName);
    if (!/^[a-z0-9]{2,80}$/.test(username)) throw new Error("first and last name must produce a valid username");
    const workEmail = `${username}mkjewels@gmail.com`;
    const officialEmail = optionalString(body.official_email);
    if (officialEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(officialEmail)) throw new Error("official email is invalid");
    // A Director's home store and department are chosen by the server.
    const branchId = isDirector ? optionalString(body.branch_id) : requiredString(body.branch_id, "branch_id");
    const departmentId = isDirector ? null : requiredString(body.department_id, "department_id");
    const designationId = optionalString(body.designation_id);
    const personalMobile = optionalString(body.personal_mobile);
    const officialMobile = optionalString(body.official_mobile);
    const phonePattern = /^\+?[0-9][0-9\s()-]{7,19}$/;
    if ((personalMobile && !phonePattern.test(personalMobile)) || (officialMobile && !phonePattern.test(officialMobile))) {
      throw new Error("mobile number format is invalid");
    }
    const buddyId = optionalString(body.buddy_id);
    const secondaryBuddyId = optionalString(body.secondary_buddy_id);
    const reportsToUserId = optionalString(body.reports_to_user_id);
    const initialPassword = requiredString(body.initial_password, "initial_password");
    if (initialPassword.length !== ADMIN_SET_PASSWORD_LENGTH) {
      throw new Error(`initial_password must be exactly ${ADMIN_SET_PASSWORD_LENGTH} characters`);
    }

    const { data: takenLogin, error: loginLookupError } = await adminClient.from("user_profiles")
      .select("id").eq("username", username).maybeSingle();
    if (loginLookupError) return json(500, { error: "Unable to check the login name" });
    if (takenLogin) return json(409, { error: "This first and last name already produce a login name in use." });

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email: workEmail,
      password: initialPassword,
      email_confirm: true,
    });
    if (createError || !created.user) {
      return json(400, { error: createError?.message ?? "Unable to create auth user" });
    }

    const { data: profileId, error: insertError } = isDirector
      ? await adminClient.rpc("create_director_profile_with_audit", {
        p_auth_user_id: created.user.id,
        p_creator_profile_id: callerProfile.id,
        p_personal_email: workEmail,
        p_first_name: firstName,
        p_last_name: lastName ?? "",
        p_official_email: officialEmail ?? "",
        p_home_branch_id: branchId,
        p_personal_mobile: personalMobile ?? "",
        p_official_mobile: officialMobile,
        p_week_off: body.week_off as string[],
        p_franchise_ids: directorFranchiseIds,
        p_branch_ids: directorBranchIds,
      })
      : await adminClient.rpc(
      "create_user_profile_with_coverage_and_audit",
      {
        p_auth_user_id: created.user.id,
        p_creator_profile_id: callerProfile.id,
        p_personal_email: workEmail,
        p_first_name: firstName,
        p_last_name: lastName ?? "",
        p_official_email: officialEmail ?? "",
        p_branch_id: branchId,
        p_department_id: departmentId,
        p_designation_id: designationId,
        p_personal_mobile: personalMobile ?? "",
        p_official_mobile: officialMobile,
        p_week_off: body.week_off as string[],
        p_user_role: userRole,
        p_buddy_id: buddyId,
        p_secondary_buddy_id: secondaryBuddyId,
        p_reports_to_user_id: reportsToUserId,
      },
    );

    if (insertError || !profileId) {
      console.error("invite profile rejected", { code: insertError?.code ?? null });
      const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id);
      if (cleanupError) console.error("invite auth cleanup failed", { code: cleanupError.code ?? null });
      return json(400, {
        error: profileSaveError(insertError),
      });
    }
    const { error: identityError } = await adminClient.rpc("set_new_user_work_identity_with_audit", { p_profile_id: profileId, p_username: username, p_personal_email: personalEmail });
    if (identityError) return json(500, { error: "The account was created but its username could not be configured. Contact a system owner." });

    const { data: createdProfile, error: createdProfileError } = await adminClient
      .from("user_profiles")
      .select("account_status,is_login_enabled")
      .eq("id", profileId)
      .single();
    if (createdProfileError || !createdProfile) return json(500, { error: "The account profile could not be verified. Contact a system owner." });
    if (createdProfile.account_status !== "active" || createdProfile.is_login_enabled !== true) {
      const { error: activationError } = await adminClient
        .from("user_profiles")
        .update({ account_status: "active", is_login_enabled: true, updated_by: callerProfile.id })
        .eq("id", profileId);
      if (activationError) {
        console.error("invite account activation failed", { code: activationError.code ?? null });
        return json(500, { error: "The account was created but could not be activated. Contact a system owner." });
      }
      const { error: activationAuditError } = await adminClient.from("audit_logs").insert({
        tenant_id: callerProfile.tenant_id,
        actor_user_id: callerProfile.id,
        action: "user_account_activated",
        module: "user_management",
        record_id: profileId,
        old_value: { account_status: createdProfile.account_status, is_login_enabled: createdProfile.is_login_enabled },
        new_value: { account_status: "active", is_login_enabled: true, reason: "new account setup" },
      });
      if (activationAuditError) {
        console.error("invite account activation audit failed", { code: activationAuditError.code ?? null });
        return json(500, { error: "The account was activated but could not be audited. Contact a system owner." });
      }
    }

    return json(201, { user_profile_id: profileId, success: true });
  } catch (error) {
    console.error("invite request rejected", { message: error instanceof Error ? error.message : "Invalid invite request" });
    return json(400, { error: error instanceof Error ? error.message : "Invalid invite request" });
  }
});
