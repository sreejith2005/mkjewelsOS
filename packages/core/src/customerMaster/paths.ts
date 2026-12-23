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
/** The walk-in address before 2026-12-14; it opens CRM V2 (crmLegacyWalkinRedirect). */
export const CRM_WALKIN_PATH = `${CRM_HOME_PATH}/walk-in`;
export const CRM_PURCHASE_SHIFTED_PATH = `${CRM_HOME_PATH}/purchase-shifted`;
export const CRM_NOT_BOUGHT_PATH = `${CRM_HOME_PATH}/not-bought`;
export const CRM_ADD_REFERRALS_PATH = `${CRM_HOME_PATH}/referrals`;
export const CRM_GIFTS_PATH = `${CRM_HOME_PATH}/offer-gifts`;
/** Calls (migration 0588): the caller's queue, calling lists and the call dashboard. */
export const CRM_CALLS_PATH = `${CRM_HOME_PATH}/calls`;

/**
 * CRM V2 (owner, 2026-12-10): new screens over the same customer master,
 * for people with the `crm.version_two` permission. See docs/architecture/crm-v2.md.
 */
export const CRM_V2_PATH = `${CRM_HOME_PATH}/v2`;
const CRM_V2_CLIENT_CODE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;

/** CRM V2's own Client database (owner 2026-12-14: its own section, like the main Client database). */
export const CRM_V2_CLIENTS_PATH = `${CRM_V2_PATH}/clients`;
/** CRM V2's dashboard (owner 2026-12-15); CRM V2 itself still opens on Walk-in. */
export const CRM_V2_DASHBOARD_PATH = `${CRM_V2_PATH}/dashboard`;
/** CRM V2's walk-in tabs (owner 2026-12-14: walk-ins live in CRM V2, no longer in CRM). */
export const CRM_V2_AVAILABILITY_PATH = `${CRM_V2_PATH}/availability`;
export const CRM_V2_FORM_SETUP_PATH = `${CRM_V2_PATH}/form-setup`;
/** CRM's lists, also inside CRM V2 (the same CRM V2 data). */
export const CRM_V2_PURCHASE_SHIFTED_PATH = `${CRM_V2_PATH}/purchase-shifted`;
export const CRM_V2_NOT_BOUGHT_PATH = `${CRM_V2_PATH}/not-bought`;
export const CRM_V2_REFERRALS_PATH = `${CRM_V2_PATH}/referrals`;
export const CRM_V2_GIFTS_PATH = `${CRM_V2_PATH}/offer-gifts`;
export const CRM_V2_CALLS_PATH = `${CRM_V2_PATH}/calls`;

/** Purchase shifted inside CRM V2, for one destination store. */
export function crmV2PurchaseShiftedPath(branchId?: string | null): string {
  return branchId ? `${CRM_V2_PURCHASE_SHIFTED_PATH}/${encodeURIComponent(branchId)}` : CRM_V2_PURCHASE_SHIFTED_PATH;
}

/**
 * The two CRMs (owner 2026-12-16, migration 0566): the same screens, each over its own customers. CRM V1 is the main
 * client database (MKC- codes), CRM V2 its own store (MKV- codes). Nothing is shared, linked or moved between them.
 * CRM V1's walk-ins are at /crm/walkins: /crm/walk-in is an older address whose visits are in CRM V2.
 */
export type CrmStore = "v1" | "v2";

export type CrmStorePaths = Readonly<Record<"dashboard" | "walkin" | "visit" | "availability" | "formSetup" | "followUps" | "purchaseShifted" | "notBought" | "referrals" | "gifts" | "calls" | "database" | "client", string>>;

export const CRM_STORE_PATHS: Readonly<Record<CrmStore, CrmStorePaths>> = {
  v1: {
    dashboard: CRM_HOME_PATH, walkin: `${CRM_HOME_PATH}/walkins`, visit: `${CRM_HOME_PATH}/walkins`, availability: `${CRM_HOME_PATH}/availability`, formSetup: `${CRM_HOME_PATH}/form-setup`,
    followUps: `${CRM_HOME_PATH}/follow-ups`, purchaseShifted: CRM_PURCHASE_SHIFTED_PATH, notBought: CRM_NOT_BOUGHT_PATH, referrals: CRM_ADD_REFERRALS_PATH, gifts: CRM_GIFTS_PATH,
    calls: CRM_CALLS_PATH, database: CUSTOMER_MASTER_PATH, client: `${CRM_HOME_PATH}/clients`,
  },
  v2: {
    dashboard: CRM_V2_DASHBOARD_PATH, walkin: CRM_V2_PATH, visit: `${CRM_V2_PATH}/walk-in`, availability: CRM_V2_AVAILABILITY_PATH, formSetup: CRM_V2_FORM_SETUP_PATH,
    followUps: `${CRM_V2_PATH}/follow-ups`, purchaseShifted: CRM_V2_PURCHASE_SHIFTED_PATH, notBought: CRM_V2_NOT_BOUGHT_PATH, referrals: CRM_V2_REFERRALS_PATH, gifts: CRM_V2_GIFTS_PATH,
    calls: CRM_V2_CALLS_PATH, database: CRM_V2_CLIENTS_PATH, client: CRM_V2_CLIENTS_PATH,
  },
};

/** The CRM an address belongs to. Outside the CRM section (Home, Tasks, forms, FMS) it is CRM V2, which captures them. */
export function crmStoreOfPath(path: string): CrmStore {
  // The Calls section works on the CRM V1 client database (owner 2026-12-21, migration 0591).
  if (path === "/calls" || path.startsWith("/calls/")) return "v1";
  return parseCrmWorkspacePath(path)?.section === "v1" || path === CUSTOMER_MASTER_PATH || path.startsWith(`${CUSTOMER_MASTER_PATH}/`) ? "v1" : "v2";
}

/** The CRM on screen now. */
export function currentCrmStore(): CrmStore {
  const { location } = globalThis as { location?: { pathname?: string } };
  return crmStoreOfPath(location?.pathname ?? "");
}

/** The CRM a customer is in, from the Client ID. */
export function crmStoreOfClient(clientCode: string): CrmStore {
  return isCrmV2ClientCode(clientCode) ? "v2" : "v1";
}

/** A customer's Client 360 in CRM V2. */
export function crmV2ClientPath(clientCode: string): string {
  return `${CRM_V2_CLIENTS_PATH}/${encodeURIComponent(clientCode)}`;
}

/**
 * CRM V2's walk-in page with the number or name already typed (a Client 360's "Add walk-in"), and for a
 * Purchase shifted visit the store and the earlier visit it continues.
 */
export function crmV2WalkinPath(query?: string | null, extra: Readonly<{ branch?: string | null; origin?: string | null }> = {}): string {
  return crmStoreWalkinPath("v2", query, extra);
}

/** The same in either CRM. */
export function crmStoreWalkinPath(store: CrmStore, query?: string | null, extra: Readonly<{ branch?: string | null; origin?: string | null }> = {}): string {
  const params = new URLSearchParams();
  const q = (query ?? "").trim();
  if (q) params.set("q", q);
  if (extra.branch) params.set("branch", extra.branch);
  if (extra.origin) params.set("origin", extra.origin);
  const text = params.toString().replace(/\+/g, "%20");
  const { walkin } = CRM_STORE_PATHS[store];
  return text ? `${walkin}?${text}` : walkin;
}

/** A walk-in's visit form inside CRM V2. */
export function crmV2WalkinVisitPath(queueId: string): string {
  return crmStoreVisitPath("v2", queueId);
}

/** The same in either CRM. */
export function crmStoreVisitPath(store: CrmStore, queueId: string): string {
  return `${CRM_STORE_PATHS[store].visit}/${encodeURIComponent(queueId)}`;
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

/** A customer's Client 360, in the CRM the customer is in. */
export function crmCustomerPath(clientCode: string): string {
  return `${CRM_STORE_PATHS[crmStoreOfClient(clientCode)].client}/${encodeURIComponent(clean(clientCode))}`;
}

/**
 * A visit's page from the CRM section. A CRM V2 customer's visits are read on their Client 360 (its Timeline);
 * the Client database's visit page is only for main-database visits.
 */
export function crmInteractionPath(interactionCode: string, clientCode: string | null | undefined): string {
  return clientCode && isCrmV2ClientCode(clientCode) ? crmCustomerPath(clientCode) : customerInteractionPath(interactionCode);
}

export type CrmView =
  | Readonly<{ view: "home" | "dashboard" | "availability" | "form_setup" | "follow_ups" | "not_bought" | "referrals" | "gifts" | "calls" }>
  | Readonly<{ view: "purchase_shifted"; branchId: string | null }>
  | Readonly<{ view: "visit"; queueId: string }>
  | Readonly<{ view: "client"; clientCode: string }>;

/** `home` is the Walk-in page. CRM V1's Client database is its own section (parseCustomerMasterPath reads it). */
export type CrmWorkspaceRoute =
  | Readonly<{ section: "database" }>
  | (Readonly<{ section: "v1" }> & CrmView)
  | (Readonly<{ section: "v2" }> & (CrmView | Readonly<{ view: "clients" }>));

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
  // Walk-ins moved to CRM V2 (2026-12-14); these older addresses (notifications, bookmarks) open there.
  if (part === "walk-in") {
    if (sub === "availability") return { section: "v2", view: "availability" };
    if (sub === "visit" && UUID.test(decoded)) return { section: "v2", view: "visit", queueId: decoded.toLowerCase() };
    return { section: "v2", view: "home" };
  }
  if (part === "v2") {
    if (sub === "walk-in") return UUID.test(decoded) ? { section: "v2", view: "visit", queueId: decoded.toLowerCase() } : { section: "v2", view: "home" };
    if (sub === "clients" && !(id && CRM_V2_CLIENT_CODE.test(decoded.toUpperCase()))) return { section: "v2", view: "clients" };
    if (sub === "dashboard") return { section: "v2", view: "dashboard" };
    return { section: "v2", ...(sharedView(sub, id, decoded) ?? { view: "home" }) };
  }
  // CRM V1 (migration 0566): the same pages over the main client database.
  if (part === "walkins") return UUID.test(decoded) ? { section: "v1", view: "visit", queueId: decoded.toLowerCase() } : { section: "v1", view: "home" };
  return { section: "v1", ...(sharedView(part, sub, decoded) ?? { view: "dashboard" }) };
}

/** The pages both CRMs have at the same name under their own address. */
function sharedView(page: string | undefined, id: string | undefined, decoded: string): CrmView | null {
  switch (page) {
    case "clients": return id && CRM_V2_CLIENT_CODE.test(decoded.toUpperCase()) ? { view: "client", clientCode: decoded.toUpperCase() } : null;
    case "availability": return { view: "availability" };
    case "form-setup": return { view: "form_setup" };
    case "purchase-shifted": return { view: "purchase_shifted", branchId: id && UUID.test(decoded) ? decoded.toLowerCase() : null };
    case "follow-ups": return { view: "follow_ups" };
    case "not-bought": return { view: "not_bought" };
    case "referrals": return { view: "referrals" };
    case "offer-gifts": return { view: "gifts" };
    case "calls": return { view: "calls" };
    default: return null;
  }
}

/**
 * The CRM V2 address of an older CRM walk-in address (/crm/walk-in...), with what it carried: the
 * register's phone becomes the typed number. Null for any other address.
 */
export function crmLegacyWalkinRedirect(path: string, search: string): string | null {
  const trimmed = path.replace(/\/+$/, "");
  if (trimmed !== CRM_WALKIN_PATH && !trimmed.startsWith(`${CRM_WALKIN_PATH}/`)) return null;
  const route = parseCrmWorkspacePath(trimmed);
  if (route?.section === "v2" && route.view === "visit") return crmV2WalkinVisitPath(route.queueId);
  if (route?.section === "v2" && route.view === "availability") return CRM_V2_AVAILABILITY_PATH;
  const params = new URLSearchParams(search);
  return crmV2WalkinPath(params.get("phone") ?? params.get("q"), { branch: params.get("branch"), origin: params.get("origin") });
}

/**
 * The client of a CRM follow-up's task, in the CRM the follow-up is in. The database writes the Client ID at the end of these tasks' titles
 * (customer.follow_up_task_title, migration 0563); null for any other task.
 */
export function crmFollowUpTaskClientPath(task: Readonly<{ source?: string | null; title?: string | null }>): string | null {
  const code = task.source === "crm" ? /\((MK[CV]-\d+)\)$/.exec(task.title ?? "")?.[1] : undefined;
  return code ? crmCustomerPath(code) : null;
}
