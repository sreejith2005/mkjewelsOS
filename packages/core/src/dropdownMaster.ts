/**
 * Dropdown Master's two display decisions: which items a category shows, and
 * the three counts above them.
 *
 * They live here because both clients draw the same tiles, and the counts are
 * not the symmetrical thing they look like — see `dropdownMasterCounts`.
 */

export type DropdownMasterItemLike = Readonly<{
  master_type: string;
  label: string;
  value: string;
  is_active?: boolean | null;
}>;

export type DropdownMasterStatusFilter = "all" | "active" | "inactive";

/** Stable list key used when a form author publishes answer choices. */
export const dropdownMasterKey = (name: string): string => name.trim().toLowerCase()
  .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
  .replace(/^([^a-z])/, "list_$1").slice(0, 60);

/**
 * An item counts as active unless it is explicitly inactive. A null
 * `is_active` — a row written before the column existed — is treated as
 * active, which is what the database's own default does.
 */
export const isDropdownMasterItemActive = (item: DropdownMasterItemLike): boolean => item.is_active !== false;

/** The rows one category shows for a given status filter and search term. */
export function filterDropdownMasterItems(
  items: readonly DropdownMasterItemLike[],
  category: string,
  status: DropdownMasterStatusFilter,
  search: string,
): readonly DropdownMasterItemLike[] {
  const needle = search.trim().toLowerCase();
  return items.filter(
    (item) =>
      item.master_type === category &&
      (status === "all" || (status === "active") === isDropdownMasterItemActive(item)) &&
      `${item.label} ${item.value} ${item.master_type}`.toLowerCase().includes(needle),
  );
}

export type DropdownMasterCounts = Readonly<{ total: number; active: number; inactive: number }>;

/**
 * The Total / Active / Inactive tiles.
 *
 * These are deliberately not three slices of one set, because the approved web
 * page does not treat them as such: **Total** and **Inactive** count the whole
 * category and ignore the search box and the status filter, while **Active**
 * counts only what is currently visible. So a search that matches nothing
 * leaves Total and Inactive standing and drops Active to zero.
 *
 * That asymmetry is reproduced here rather than corrected. It is the approved
 * product's behaviour, and web and mobile agreeing matters more than the tiles
 * summing; changing it is a product decision, not a porting one.
 */
export function dropdownMasterCounts(
  items: readonly DropdownMasterItemLike[],
  category: string,
  visibleItems: readonly DropdownMasterItemLike[],
): DropdownMasterCounts {
  const inCategory = items.filter((item) => item.master_type === category);
  return {
    total: inCategory.length,
    active: visibleItems.filter(isDropdownMasterItemActive).length,
    inactive: inCategory.filter((item) => item.is_active === false).length,
  };
}

/** The groups Dropdown Master sorts its lists into, in the order shown. */
export const DROPDOWN_GROUPS = [["company", "Company"], ["customers", "Customers"], ["jewellery", "Jewellery"], ["tasks", "Tasks"], ["other", "Other"], ["forms", "Inside one form"]] as const;
export type DropdownGroup = (typeof DROPDOWN_GROUPS)[number][0];
const GROUP_OF: Readonly<Record<Exclude<DropdownGroup, "other" | "forms">, RegExp>> = {
  company: /^(designation|week_off|working_status|resignation_reason|leave_type|branch|crm_branch|department)$/,
  tasks: /^(task_|work_to_be_done)/,
  jewellery: /^(product_category|jewellery_|purity|finish|diamond_|solitaire_|metal|gemstone)/,
  customers: /^(crm|client_|lead_|call_|gift_|snack_|sugar_|beverage|caste|gender|occupation|occasion|bridal_|wedding_|potential_|high_potential|buy_|not_bought|communication_|type_of_appointment)/,
};
export function dropdownGroup(key: string): Exclude<DropdownGroup, "forms"> {
  return (["company", "tasks", "jewellery", "customers"] as const).find((group) => GROUP_OF[group].test(key)) ?? "other";
}
const LIST_NAMES: Readonly<Record<string, string>> = { designation: "Designations", branch: "Branch, in forms", crm_branch: "Branch, in CRM", crm_source: "CRM source", crm: "CRM", crm_executive_handler: "CRM executive handler" };
/** A list's name as people read it; keys nobody named are written out. */
export const dropdownListName = (key: string): string => LIST_NAMES[key] ?? key.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
