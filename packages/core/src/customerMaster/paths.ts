/**
 * Customer master links. These are the only definitions of the addresses of
 * the customer list, a customer's page and an interaction's page, so any
 * section of the app can link to them by the codes people see.
 */
export const CUSTOMER_MASTER_PATH = "/crm/master";

/** The CRM workspace's Dashboard, where the CRM menu opens (owner brief 2026-12-07). */
export const CRM_HOME_PATH = "/crm";

/** The Client database's Overview (it was /crm until the workspace took that address). */
export const CRM_OVERVIEW_PATH = `${CUSTOMER_MASTER_PATH}/overview`;

export type CustomerMasterRoute =
  | Readonly<{ view: "home" }>
  | Readonly<{ view: "list" }>
  | Readonly<{ view: "client"; code: string }>
  | Readonly<{ view: "interaction"; code: string }>
  | Readonly<{ view: "review" }>
  | Readonly<{ view: "table" }>
  | Readonly<{ view: "standards" }>
  | Readonly<{ view: "verified" }>;

/** The review of records that may be the same person (migration 0438). */
export const CUSTOMER_REVIEW_PATH = `${CUSTOMER_MASTER_PATH}/review`;

/** Every field as a column, any filter (migration 0454). */
export const CUSTOMER_TABLE_PATH = `${CUSTOMER_MASTER_PATH}/table`;

/** Data standards: reference values, mapping rules and their review (migration 0455). */
export const CUSTOMER_STANDARDS_PATH = `${CUSTOMER_MASTER_PATH}/standards`;

/** Verified data: progress and trusted sheets (migration 0527). */
export const CUSTOMER_VERIFIED_PATH = `${CUSTOMER_MASTER_PATH}/verified`;

const clean = (code: string) => code.trim().toUpperCase();

/** The page of one customer, by MKC code. */
export function customerProfilePath(clientCode: string): string {
  return `${CUSTOMER_MASTER_PATH}/c/${encodeURIComponent(clean(clientCode))}`;
}

/** The page of one interaction, by MKI code. */
export function customerInteractionPath(interactionCode: string): string {
  return `${CUSTOMER_MASTER_PATH}/i/${encodeURIComponent(clean(interactionCode))}`;
}

/** Null when the path is not a customer master address. An unknown sub-path is the list. */
export function parseCustomerMasterPath(path: string): CustomerMasterRoute | null {
  if (path !== CUSTOMER_MASTER_PATH && !path.startsWith(`${CUSTOMER_MASTER_PATH}/`)) return null;
  const [kind, raw] = path.slice(CUSTOMER_MASTER_PATH.length + 1).split("/");
  let code = "";
  try { code = clean(decodeURIComponent(raw ?? "")); } catch { code = ""; }
  if (kind === "c" && /^MKC-\d+$/.test(code)) return { view: "client", code };
  if (kind === "i" && /^MKI-\d+$/.test(code)) return { view: "interaction", code };
  if (kind === "overview") return { view: "home" };
  if (kind === "review") return { view: "review" };
  if (kind === "table") return { view: "table" };
  if (kind === "standards") return { view: "standards" };
  if (kind === "verified") return { view: "verified" };
  return { view: "list" };
}

// ---------------------------------------------------------------------------
// The CRM workspace (owner brief 2026-12-07): Dashboard, Client walk-in,
// Purchase shifted, Not bought, Add referrals and Offer gift data beside the
// Client database (/crm/master, unchanged).
// ---------------------------------------------------------------------------
export const CRM_WALKIN_PATH = `${CRM_HOME_PATH}/walk-in`;
export const CRM_QUEUE_PATH = `${CRM_WALKIN_PATH}/queue`;
export const CRM_AVAILABILITY_PATH = `${CRM_WALKIN_PATH}/availability`;
export const CRM_PURCHASE_SHIFTED_PATH = `${CRM_HOME_PATH}/purchase-shifted`;
export const CRM_NOT_BOUGHT_PATH = `${CRM_HOME_PATH}/not-bought`;
export const CRM_ADD_REFERRALS_PATH = `${CRM_HOME_PATH}/referrals`;
export const CRM_GIFTS_PATH = `${CRM_HOME_PATH}/offer-gifts`;

/**
 * CRM V2 (owner, 2026-12-10): new screens over the same customer master,
 * for people with the `crm.version_two` permission. See docs/architecture/crm-v2.md.
 */
export const CRM_V2_PATH = `${CRM_HOME_PATH}/v2`;
const CRM_V2_CLIENT_CODE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;

/** CRM V2's own Client database (owner 2026-12-14: its own section, like the main Client database). */
export const CRM_V2_CLIENTS_PATH = `${CRM_V2_PATH}/clients`;

/** A customer's Client 360 in CRM V2. */
export function crmV2ClientPath(clientCode: string): string {
  return `${CRM_V2_CLIENTS_PATH}/${encodeURIComponent(clientCode)}`;
}

/** CRM V2's walk-in page, with the number or name already typed (from a Client 360's "Add walk-in"). */
export function crmV2WalkinPath(query?: string | null): string {
  const q = (query ?? "").trim();
  return q ? `${CRM_V2_PATH}?q=${encodeURIComponent(q)}` : CRM_V2_PATH;
}

/** A walk-in's visit form inside CRM V2. */
export function crmV2WalkinVisitPath(queueId: string): string {
  return `${CRM_V2_PATH}/walk-in/${encodeURIComponent(queueId)}`;
}

/**
 * Since migration 0535 the CRM section keeps its customers in CRM V2's own store (MKV- codes); the main client
 * database keeps MKC-. The Client database cannot see a CRM V2 customer, so the CRM screens link one through these.
 */
export function isCrmV2ClientCode(clientCode: string | null | undefined): boolean {
  return /^MKV-\d+$/.test((clientCode ?? "").trim().toUpperCase());
}

/** Where a CRM V2 customer first came from (customer.clients.first_source), in words for the CRM V2 list. */
export function crmV2SourceLabel(firstSource: string | null | undefined): string {
  switch (firstSource) {
    case "crm_walkin": return "Walk-in form";
    case "crm_referral": return "Referral";
    case "app_form": return "Form";
    case "app_fms": return "FMS";
    default: return firstSource ? "Other" : "Not recorded";
  }
}

/** A customer's page from the CRM section: Client 360 for a CRM V2 customer, the Client database otherwise. */
export function crmCustomerPath(clientCode: string): string {
  return isCrmV2ClientCode(clientCode) ? crmV2ClientPath(clientCode.trim().toUpperCase()) : customerProfilePath(clientCode);
}

/**
 * A visit's page from the CRM section. A CRM V2 customer's visits are read on their Client 360 (its Timeline);
 * the Client database's visit page is only for main-database visits.
 */
export function crmInteractionPath(interactionCode: string, clientCode: string | null | undefined): string {
  return clientCode && isCrmV2ClientCode(clientCode) ? crmCustomerPath(clientCode) : customerInteractionPath(interactionCode);
}

/** The walk-in register form, filled in with a number and a name. */
export function crmWalkinRegisterPath(prefill: Readonly<{ phone?: string | null; name?: string | null }> = {}): string {
  const params = new URLSearchParams();
  if (prefill.phone) params.set("phone", prefill.phone);
  if (prefill.name) params.set("name", prefill.name);
  const query = params.toString();
  return query ? `${CRM_WALKIN_PATH}?${query}` : CRM_WALKIN_PATH;
}

/** The walk-in visit form of one queue entry. */
export function crmWalkinVisitPath(queueId: string): string {
  return `${CRM_WALKIN_PATH}/visit/${encodeURIComponent(queueId)}`;
}

/** Purchase shifted to one destination store. */
export function crmPurchaseShiftedPath(branchId?: string | null): string {
  return branchId ? `${CRM_PURCHASE_SHIFTED_PATH}/${encodeURIComponent(branchId)}` : CRM_PURCHASE_SHIFTED_PATH;
}

export type CrmWorkspaceSection = "dashboard" | "walkin" | "purchase_shifted" | "not_bought" | "referrals" | "gifts" | "database" | "v2";

export type CrmWorkspaceRoute =
  | Readonly<{ section: "dashboard" }>
  | Readonly<{ section: "walkin"; view: "register" | "queue" | "availability" }>
  | Readonly<{ section: "walkin"; view: "visit"; queueId: string }>
  | Readonly<{ section: "purchase_shifted"; branchId: string | null }>
  | Readonly<{ section: "not_bought" }>
  | Readonly<{ section: "referrals" }>
  | Readonly<{ section: "gifts" }>
  | Readonly<{ section: "database" }>
  | Readonly<{ section: "v2"; view: "home" }>
  | Readonly<{ section: "v2"; view: "clients" }>
  | Readonly<{ section: "v2"; view: "visit"; queueId: string }>
  | Readonly<{ section: "v2"; view: "client"; clientCode: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Null when the path is not a CRM address. /crm/master and everything under it
 * is the Client database (parseCustomerMasterPath reads it); an unknown CRM
 * sub-path opens the Dashboard.
 */
export function parseCrmWorkspacePath(path: string): CrmWorkspaceRoute | null {
  const trimmed = path.replace(/\/+$/, "") || "/";
  if (trimmed !== CRM_HOME_PATH && !trimmed.startsWith(`${CRM_HOME_PATH}/`)) return null;
  if (trimmed === CUSTOMER_MASTER_PATH || trimmed.startsWith(`${CUSTOMER_MASTER_PATH}/`)) return { section: "database" };
  const [part, sub, id] = trimmed.slice(CRM_HOME_PATH.length + 1).split("/");
  let decoded = "";
  try { decoded = decodeURIComponent(id ?? sub ?? ""); } catch { decoded = ""; }
  if (part === "walk-in") {
    if (sub === "queue") return { section: "walkin", view: "queue" };
    if (sub === "availability") return { section: "walkin", view: "availability" };
    if (sub === "visit" && UUID.test(decoded)) return { section: "walkin", view: "visit", queueId: decoded.toLowerCase() };
    return { section: "walkin", view: "register" };
  }
  if (part === "purchase-shifted") return { section: "purchase_shifted", branchId: sub && UUID.test(decoded) ? decoded.toLowerCase() : null };
  if (part === "not-bought") return { section: "not_bought" };
  if (part === "referrals") return { section: "referrals" };
  if (part === "offer-gifts") return { section: "gifts" };
  if (part === "v2") {
    const code = decoded.toUpperCase();
    if (sub === "clients" && id && CRM_V2_CLIENT_CODE.test(code)) return { section: "v2", view: "client", clientCode: code };
    if (sub === "clients") return { section: "v2", view: "clients" };
    if (sub === "walk-in" && UUID.test(decoded)) return { section: "v2", view: "visit", queueId: decoded.toLowerCase() };
    return { section: "v2", view: "home" };
  }
  return { section: "dashboard" };
}
