import { getSupabase } from "@jewelos/api-client/client";
import { parseAssignmentPeople, parsePersonTaskList, type AssignmentPerson, type PersonTaskList } from "@jewelos/core/taskAssignments";

/** Task Control > Assigned (0666): everyone the leader may see, with how many tasks of each kind they have. */
export async function fetchTaskAssignments(signal?: AbortSignal): Promise<AssignmentPerson[]> {
  const request = getSupabase().rpc("get_task_assignments_v1");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return parseAssignmentPeople(data);
}

/** One person's recurring, one-time and as-needed tasks; without a person, the caller's own. The server decides whose list opens. */
export async function fetchPersonTaskList(userId: string | null, signal?: AbortSignal): Promise<PersonTaskList> {
  const request = getSupabase().rpc("get_person_task_list_v1", userId ? { p_user: userId } : {});
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return parsePersonTaskList(data);
}
