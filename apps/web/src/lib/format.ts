export const PHONE_PATTERN = /^\+?[0-9][0-9\s()-]{7,19}$/;

export function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .filter((letter): letter is string => Boolean(letter));
  return letters.join("").toUpperCase().slice(0, 2) || "?";
}

/** A person's role as shown: `crm` is the stored role of the CRM department's Staff (migration 0572), not a role of its own. */
export const roleTitle = (role: string): string => role === "crm" ? "Staff" : role === "hr" ? "HR" : titleCase(role);
/** A role as a group of people a form, workflow or rule is for. */
export const roleGroupTitle = (role: string): string => role === "crm" ? "CRM department" : roleTitle(role);

export function titleCase(value: string): string {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** The migration that adds a CRM function the app may call before the database has it. */
const CRM_FUNCTION_MIGRATIONS: Readonly<Record<string, string>> = {
  walkin_list: "0577",
  // JewelOS Calling phase 2.
  call_upload: "0590", call_message: "0590", call_performance: "0590", call_insights: "0590", call_insights_setup: "0590",
};

/** Calling functions not listed above came with JewelOS Calling (migration 0588). */
const migrationOf = (name: string): string | undefined => CRM_FUNCTION_MIGRATIONS[name] ?? (name.startsWith("call_") ? "0588" : undefined);

export function errorMessage(error: unknown): string {
  const text = messageOf(error);
  // The app is ahead of the database until the owner applies the update (CRM functions, from migration 0566 on).
  const missing = /could not find the function public\.crm_(v1_|v2_)?(\w+)/i.exec(text);
  if (!missing) return text;
  const migration = migrationOf(missing[2]!.toLowerCase());
  if (!migration && !missing[1]) return text;
  return `This part of the CRM needs the database update ${migration ?? "0567"}. Ask the person who runs JewelOS updates to apply it.`;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Something went wrong";
}

type EdgeFunctionErrorContext = {
  clone?: () => EdgeFunctionErrorContext;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
};

function functionResponseMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  for (const key of ["error", "message"] as const) {
    if (typeof record[key] === "string" && record[key].trim()) {
      return record[key];
    }
  }
  return null;
}

/** Reads only the intentionally safe `error` field returned by an Edge Function. */
export async function edgeFunctionErrorMessage(error: unknown): Promise<string> {
  if (typeof error !== "object" || error === null || !("context" in error)) {
    return errorMessage(error);
  }

  const context = error.context;
  if (typeof context !== "object" || context === null) return errorMessage(error);
  const response = context as EdgeFunctionErrorContext;
  const readable = response.clone?.() ?? response;
  if (typeof readable.json !== "function" && typeof readable.text !== "function") return errorMessage(error);

  try {
    if (typeof readable.json !== "function") throw new Error("No JSON response reader");
    const payload = await readable.json();
    const message = functionResponseMessage(payload);
    if (message) return message;
  } catch {
    if (typeof readable.text === "function") {
      try {
        const payload = JSON.parse(await readable.text());
        const message = functionResponseMessage(payload);
        if (message) return message;
      } catch {
        // The ordinary error remains the final fallback.
      }
    }
  }
  return errorMessage(error);
}
