/**
 * The company interface: which presentation (Classic or Focus) everyone in a
 * tenant sees. One router, session, permission resolver and data layer serve
 * both; this only decides how the screens are drawn.
 *
 * The company choice lives in the database (`get_company_interface`,
 * `set_company_interface_with_audit`); only the actual Super Admin may change
 * it, and the database enforces that. A preview is a session-only choice of
 * the verified Super Admin on one device and never a company decision.
 */
export const COMPANY_INTERFACES = ["classic", "focus"] as const;
export type CompanyInterface = typeof COMPANY_INTERFACES[number];

/** Missing, unreadable or invalid configuration always means Classic. */
export const DEFAULT_COMPANY_INTERFACE: CompanyInterface = "classic";

export const COMPANY_INTERFACE_LABELS: Readonly<Record<CompanyInterface, string>> = {
  classic: "Classic",
  focus: "Focus",
};

export type CompanyInterfaceSetting = Readonly<{
  interface: CompanyInterface;
  /** Increases by one on every confirmed change; used to reject stale writes and late responses. */
  revision: number;
}>;

export const DEFAULT_COMPANY_INTERFACE_SETTING: CompanyInterfaceSetting = { interface: DEFAULT_COMPANY_INTERFACE, revision: 0 };

export function isCompanyInterface(value: unknown): value is CompanyInterface {
  return typeof value === "string" && (COMPANY_INTERFACES as readonly string[]).includes(value);
}

/**
 * Reads the server's answer. Anything that is not exactly the expected shape
 * returns null so the caller keeps its last valid choice (or Classic).
 */
export function parseCompanyInterfaceSetting(value: unknown): CompanyInterfaceSetting | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const revision = record.revision;
  if (!isCompanyInterface(record.interface)) return null;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0) return null;
  return { interface: record.interface, revision };
}

/**
 * Accepts a newer answer and ignores an older one, so a late response from an
 * earlier request never replaces what the server has since confirmed.
 */
export function newerCompanyInterfaceSetting(current: CompanyInterfaceSetting | null, next: CompanyInterfaceSetting): CompanyInterfaceSetting {
  if (!current) return next;
  return next.revision >= current.revision ? next : current;
}

/** A Super Admin's preview on one device, tied to the person and tenant that started it. */
export type InterfacePreview = Readonly<{ interface: CompanyInterface; userId: string; tenantId: string }>;

export type InterfaceResolution = Readonly<{
  /** What this device draws now. */
  resolved: CompanyInterface;
  /** True while a valid preview overrides the company choice. */
  previewing: boolean;
  /** True when Focus is the choice but failed to load on this device for this revision. */
  recovered: boolean;
}>;

/**
 * Decides what this device shows.
 *
 * - No signed-in identity: Classic, so screens before sign-in never reveal a
 *   tenant's choice.
 * - A preview counts only for the verified Super Admin of the same user and
 *   tenant that started it; anyone else's stored preview is ignored.
 * - Focus that failed to load for this revision falls back to Classic on this
 *   device only. It never changes the company choice.
 */
export function resolveCompanyInterface(input: Readonly<{
  setting: CompanyInterfaceSetting | null;
  identity: Readonly<{ userId: string; tenantId: string; isSuperAdmin: boolean }> | null;
  preview: InterfacePreview | null;
  focusFailedRevision: number | null;
}>): InterfaceResolution {
  const { identity, preview, setting, focusFailedRevision } = input;
  if (!identity) return { resolved: DEFAULT_COMPANY_INTERFACE, previewing: false, recovered: false };
  const previewValid = previewAllowed(preview, identity);
  const chosen = previewValid && preview ? preview.interface : setting?.interface ?? DEFAULT_COMPANY_INTERFACE;
  const revision = setting?.revision ?? 0;
  const failed = chosen === "focus" && focusFailedRevision !== null && focusFailedRevision === revision;
  return { resolved: failed ? "classic" : chosen, previewing: previewValid, recovered: failed };
}

export function previewAllowed(preview: InterfacePreview | null, identity: Readonly<{ userId: string; tenantId: string; isSuperAdmin: boolean }> | null): boolean {
  return Boolean(preview && identity && identity.isSuperAdmin && preview.userId === identity.userId && preview.tenantId === identity.tenantId);
}

/** The confirmation shown before publishing, in plain words. */
export function companyInterfaceConfirmation(companyName: string, next: CompanyInterface): string {
  const name = companyName.trim() || "your company";
  return next === "focus"
    ? `Switch everyone at ${name} to Focus? People filling a form will finish first.`
    : `Switch everyone at ${name} back to Classic? People filling a form will finish first.`;
}
