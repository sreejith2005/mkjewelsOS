// Kept apart from the board itself: the application menu needs only these links when it starts.
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Tasks -> FMS (Level 1) and one workflow's board (Level 2). Both entry points use these links. */
export const FMS_TASKS_BOARD_BASE = "/tasks?view=fms";
export function fmsTaskBoardPath(familyId?: string): string {
  if (!familyId) return FMS_TASKS_BOARD_BASE;
  if (!uuidPattern.test(familyId)) throw new Error("Invalid FMS workflow");
  return `${FMS_TASKS_BOARD_BASE}&workflow=${familyId}`;
}
/** The workflow a Tasks -> FMS URL opens, or "" for the workflow list. */
export function fmsTaskBoardFamily(search: string): string {
  const params = new URLSearchParams(search);
  const id = params.get("view") === "fms" ? params.get("workflow") ?? "" : "";
  return uuidPattern.test(id) ? id.toLowerCase() : "";
}
