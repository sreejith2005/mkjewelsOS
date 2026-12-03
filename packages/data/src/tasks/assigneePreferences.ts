import { getSupabase } from "@jewelos/api-client/client";

export async function loadTaskAssigneePreferences() {
  const { data, error } = await getSupabase().rpc("get_task_assignee_preferences").single();
  if (error) throw error;
  return { isDirector: data.is_director, pinnedUserId: data.pinned_user_id ?? null };
}

export async function saveTaskAssigneePin(userId: string | null) {
  const { error } = await getSupabase().rpc("save_task_assignee_pin", userId === null ? {} : { p_user_id: userId });
  if (error) throw error;
}
