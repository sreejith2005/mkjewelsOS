// @vitest-environment jsdom
// The Clients tab with what the Table view used to do (2026-12-26): columns, conditions, sorting, ticks.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerListRow, CustomerTableField } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), fields: vi.fn(), values: vi.fn(), prefs: vi.fn(), counts: vi.fn(), saveSets: vi.fn(), desktop: { on: true },
  access: { permissions: { "customers.export": true } as Record<string, boolean> },
}));
vi.mock("./api", () => ({
  loadCustomerSourceChoices: () => Promise.resolve({ sources: [], sheets: [], waiting: 0 }),
  CUSTOMER_LIST_PAGE_SIZE: 50, loadCustomerList: mocks.list, loadCustomerListFilters: () => Promise.resolve({ total: 120, cities: [{ value: "Mumbai", count: 80 }], communities: [], first_sources: [], segments: {}, import: [] }),
  loadCustomerTableFields: mocks.fields, loadCustomerTableValues: mocks.values, loadCustomerViewPrefs: mocks.prefs, loadCustomerFieldCounts: mocks.counts, saveCustomerColumnSets: mocks.saveSets,
  loadCustomerDataSuggest: () => Promise.resolve({ text: "", words: [], values: [], index: null }), loadCustomerDataWords: () => Promise.resolve([]), loadCustomerDataCounts: () => Promise.resolve(null), loadCustomerDataWhy: () => Promise.resolve({}),
  loadCustomerExportHistory: () => Promise.resolve([]),
}));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => mocks.desktop.on }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));

import { CustomerMasterList, CustomerMasterPage, resetCustomerMasterListState } from "@/pages/CustomerMasterPage";

const field = (key: string, label: string, card: string, type: CustomerTableField["type"] = "text", sortable = true): CustomerTableField => ({ key, label, card, type, filterable: true, sortable });
const fields: CustomerTableField[] = [
  field("client_code", "Customer code", "Customer"), field("name", "Name", "Customer"), field("phone", "Phone", "Customer", "text", false), field("segment", "Client or lead", "Customer"), field("lifecycle_stage", "Stage", "Customer"),
  field("source", "Source", "Customer"), field("city", "City", "Address"), field("pincode", "Pincode", "Address"), field("occupation", "Occupation", "Personal"), field("dob", "Date of birth", "Personal", "date"),
  field("last_contacted_at", "Last reached", "Contact", "datetime"), field("next_follow_up_at", "Next follow-up", "Contact", "datetime", false), field("interaction_count", "Interactions", "Contact", "number"),
  field("store", "Store", "Store and sales"), field("notes", "Notes", "Other details"),
];
const row = (n: number, name: string): CustomerListRow => ({
  client_id: `id-${n}`, client_code: `MKC-10000${n}`, household_code: null, primary_name: name, primary_phone: `91982005400${n}`, segment: "lead", lifecycle_stage: "lead", city: "Mumbai", community: null,
  first_source: "runo", first_seen_at: null, last_contacted_at: null, last_attempt_at: null, interaction_count: 0, successful_interaction_count: 0, next_follow_up_at: null, values: { occupation: "Doctor", store: null },
});
const show = () => render(<CustomerMasterList onOpenClient={open} />);
const open = vi.fn();

beforeEach(() => {
  resetCustomerMasterListState();
  mocks.desktop.on = true; mocks.access.permissions = { "customers.export": true };
  mocks.fields.mockResolvedValue(fields); mocks.prefs.mockResolvedValue({});
  mocks.values.mockResolvedValue([{ value: "Mumbai", count: 12 }, { value: "Pune", count: 3 }]);
  mocks.counts.mockResolvedValue({ total: 120, counts: { segment: 120, city: 100, occupation: 12, store: 4 } });
  mocks.saveSets.mockImplementation((sets: unknown) => Promise.resolve(sets));
  mocks.list.mockResolvedValue({ total: 120, rows: [row(1, "Asha Shah"), row(2, "Ravi Mehta")], rules: 1 });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const chooseColumns = async () => { fireEvent.click(screen.getByRole("button", { name: /^Columns/ })); return screen.findByRole("dialog", { name: "Columns" }); };

it("starts with the list's own columns and asks for nothing more", async () => {
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  expect(screen.getAllByRole("columnheader").map((item) => item.textContent)).toEqual(["Customer", "Type", "Stage", "Location", "Source", "Last contact", "Next follow-up", "Contacts"]);
  expect(mocks.list.mock.calls[0]).toHaveLength(2);
  expect(mocks.fields).not.toHaveBeenCalled();
});

it("adds columns, with name and phone always first, and asks only for what the list does not carry", async () => {
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  const dialog = await chooseColumns();
  expect(within(dialog).queryByRole("checkbox", { name: "Name" })).toBeNull();
  expect(within(dialog).getAllByText("Always first")).toHaveLength(2);
  fireEvent.click(within(dialog).getByRole("button", { name: /^Clear all/ }));
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Occupation/ }));
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^City/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Show 4 columns" }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.anything(), 0, "main", ["occupation"]));
  expect(screen.getAllByRole("columnheader").map((item) => item.textContent)).toEqual(["Customer", "Occupation", "Location"]);
  expect(screen.getAllByText("Doctor")).toHaveLength(2);
  expect(screen.getAllByText(/98200 ?54001/).length).toBeGreaterThan(0);
});

it("chooses in bulk: sets, all with data, a whole group, a search, and a Shift-press range", async () => {
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  const dialog = await chooseColumns();
  const order = () => within(within(dialog).getByRole("region", { name: "Order" })).getAllByRole("listitem").map((item) => item.firstElementChild?.textContent);
  fireEvent.click(await within(dialog).findByRole("button", { name: /All with data\s*6/ }));
  expect(order()).toEqual(["Name", "Phone", "Client or lead", "City", "Occupation", "Store"]);
  expect(within(dialog).getByText("12 of 120")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: /^All fields/ }));
  expect(order()).toHaveLength(fields.length);
  fireEvent.click(within(dialog).getByRole("button", { name: /^Basic/ }));
  expect(order()).toEqual(["Name", "Phone", "Client or lead", "City"]);
  const personal = within(dialog).getByRole("checkbox", { name: "All of Address" }) as HTMLInputElement;
  expect(personal.indeterminate).toBe(true);
  fireEvent.click(personal);
  expect(order()).toEqual(["Name", "Phone", "Client or lead", "City", "Pincode"]);
  fireEvent.change(within(dialog).getByRole("searchbox", { name: "Find a field" }), { target: { value: "st" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /^Select these / }));
  expect(order()).toContain("Store"); expect(order()).toContain("Stage");
  fireEvent.change(within(dialog).getByRole("searchbox", { name: "Find a field" }), { target: { value: "" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /^Clear all/ }));
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^City/ }));
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Date of birth/ }), { shiftKey: true });
  expect(order()).toEqual(["Name", "Phone", "City", "Pincode", "Occupation", "Date of birth"]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Move Date of birth up" }));
  expect(order().slice(-2)).toEqual(["Date of birth", "Occupation"]);
});

it("keeps My sets: save, use, rename, delete", async () => {
  mocks.prefs.mockResolvedValue({ column_sets: [{ name: "Diwali", columns: ["occupation", "a_field_that_went_away"] }] });
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  const dialog = await chooseColumns();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Diwali" }));
  expect(within(dialog).getByRole("button", { name: "Show 3 columns" })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Save these columns" }));
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Name of the set" }), { target: { value: "Doctors" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.saveSets).toHaveBeenLastCalledWith([expect.objectContaining({ name: "Diwali" }), { name: "Doctors", columns: ["occupation"] }]));
  fireEvent.click(await within(dialog).findByRole("button", { name: "Rename Doctors" }));
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Name of the set" }), { target: { value: "Medical" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.saveSets).toHaveBeenLastCalledWith([expect.objectContaining({ name: "Diwali" }), expect.objectContaining({ name: "Medical" })]));
  fireEvent.click(await within(dialog).findByRole("button", { name: "Delete Medical" }));
  await waitFor(() => expect(mocks.saveSets).toHaveBeenLastCalledWith([expect.objectContaining({ name: "Diwali" })]));
});

it("sorts by a heading, and the sort list says so", async () => {
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  fireEvent.click(within(screen.getByRole("columnheader", { name: "Location" })).getByRole("button"));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ columnSort: [{ field: "city", dir: "asc" }] }), 0));
  expect(screen.getByRole("columnheader", { name: "Location" }).getAttribute("aria-sort")).toBe("ascending");
  expect(within(screen.getByRole("columnheader", { name: "Next follow-up" })).queryByRole("button")).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "newest" } });
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "newest", columnSort: null }), 0));
});

it("builds conditions in the same Filters panel, each one a chip that can be taken off (migration 0466 values)", async () => {
  mocks.values.mockResolvedValue([{ value: "Engineer", count: 40, code: "occupation:engineer" }, { value: "engeneer", count: 2, code: "@engeneer", written: true }]);
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  expect(screen.getByRole("combobox", { name: "City" })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Add condition" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Field" }), { target: { value: "occupation" } });
  expect(await screen.findByText("As written (not standardized yet)")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /Engineer/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /engeneer/ }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({
    filter: expect.objectContaining({ items: [expect.objectContaining({ field: "occupation", op: "is_any_of", value: ["occupation:engineer", "@engeneer"] })] }) }), 0));
  fireEvent.click(screen.getByRole("button", { name: "Remove filter Occupation is any of Engineer, engeneer (as written)" }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ filter: expect.objectContaining({ items: [] }) }), 0));
});

it("opens from anywhere on the row, but not from a tick, and in another tab with a middle press", async () => {
  const tab = vi.spyOn(window, "open").mockImplementation(() => null);
  show();
  const link = await screen.findByRole("link", { name: "Open Asha Shah" });
  expect(link.getAttribute("href")).toBe("/crm/master/c/MKC-100001");
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Asha Shah" }));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText("Never").find((item) => !item.closest(".lg\\:hidden"))!);
  expect(open).toHaveBeenCalledWith("MKC-100001");
  fireEvent(screen.getByText(/98200 ?54002/), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  expect(tab).toHaveBeenCalledWith("/crm/master/c/MKC-100002", "_blank", "noopener");
  expect(open).toHaveBeenCalledTimes(1);
});

it("ticks a page and then every match, keeps ticks over a sort, and clears them with a new filter", async () => {
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick every client on this page" }));
  expect(screen.getByText("2 ticked.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Tick all 120 that match" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Ravi Mehta" }));
  expect(screen.getByText("All 119 clients that match are ticked (1 unticked).")).toBeTruthy();
  fireEvent.click(within(screen.getByRole("columnheader", { name: "Customer" })).getByRole("button"));
  expect(screen.getByRole("button", { name: "Export (119 ticked)" })).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /Include data problems/ }));
  await waitFor(() => expect(screen.queryByText(/ticked\b.*\./)).toBeNull());
});

it("has no ticks and no Export without the permission", async () => {
  mocks.access.permissions = {};
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /^Tick/ })).toBeNull();
});

it("comes back with the same columns, sort, conditions and ticks", async () => {
  const first = show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  const dialog = await chooseColumns();
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Occupation/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Show 10 columns" }));
  fireEvent.click(within(await screen.findByRole("columnheader", { name: "Occupation" })).getByRole("button"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Asha Shah" }));
  first.unmount(); mocks.list.mockClear();
  show();
  expect(await screen.findByRole("columnheader", { name: "Occupation" })).toBeTruthy();
  expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ columnSort: [{ field: "occupation", dir: "asc" }] }), 0, "main", ["occupation"]);
  expect((await screen.findByRole("checkbox", { name: "Tick Asha Shah" })) as HTMLInputElement).toHaveProperty("checked", true);
});

it("shows chosen columns on a phone as labels and values, the rest behind More", async () => {
  mocks.desktop.on = false;
  show();
  await screen.findByRole("link", { name: "Open Asha Shah" });
  expect(screen.queryByText("More", { exact: false, selector: "button" })).toBeNull();
  const dialog = await chooseColumns();
  fireEvent.click(within(dialog).getByRole("button", { name: /^All fields/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: /^Show / }));
  const more = await screen.findAllByRole("button", { name: /^More \(/ });
  expect(screen.queryByText("Occupation", { selector: "dt" })).toBeNull();
  fireEvent.click(more[0]!);
  expect(screen.getByText("Occupation", { selector: "dt" })).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  expect(screen.queryByRole("checkbox", { name: "Tick this page" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Asha Shah" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick this page" }));
  expect(screen.getByText("2 ticked.")).toBeTruthy();
});

it("turns the old Table view address into the Clients tab, in place", async () => {
  window.history.pushState({}, "", "/crm/master/table");
  const steps = window.history.length;
  const navigate = vi.fn();
  render(<CustomerMasterPage navigate={navigate} path="/crm/master/table" />);
  await screen.findByRole("link", { name: "Open Asha Shah" });
  expect(window.location.pathname).toBe("/crm/master");
  expect(window.history.length).toBe(steps);
  expect(navigate).toHaveBeenCalledWith("/crm/master");
});

it("leaves CRM V2's list as it was", async () => {
  render(<CustomerMasterList onOpenClient={open} store="v2" />);
  expect(await screen.findByRole("button", { name: "Open Asha Shah" })).toBeTruthy();
  expect(mocks.list).toHaveBeenCalledWith(expect.anything(), 0, "v2");
  for (const name of [/^Columns/, /^Export/]) expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByRole("columnheader")).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /^Tick/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  expect(screen.queryByRole("region", { name: "Advanced conditions" })).toBeNull();
});
