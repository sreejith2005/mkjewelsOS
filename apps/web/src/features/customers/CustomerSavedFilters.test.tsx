// @vitest-environment jsdom
// Saved filters in the Clients tab (0653).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerListRow } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), filters: vi.fn(), saved: vi.fn(), counts: vi.fn(), preview: vi.fn(), save: vi.fn(), revert: vi.fn(), page: vi.fn(), choose: vi.fn(), matches: vi.fn(), tags: vi.fn(), wide: { on: true },
  access: { permissions: {} as Record<string, boolean> },
}));
vi.mock("./api", () => ({
  CUSTOMER_LIST_PAGE_SIZE: 50, loadCustomerList: mocks.list, loadCustomerListFilters: mocks.filters, loadCustomerTableFields: () => Promise.resolve([]),
  loadCustomerDataSuggest: () => Promise.resolve({ text: "", words: [], values: [], index: null }), loadCustomerDataWords: () => Promise.resolve([]), loadCustomerDataCounts: () => Promise.resolve(null), loadCustomerDataWhy: () => Promise.resolve({}),
  loadCustomerSavedFilters: mocks.saved, loadCustomerSavedCounts: mocks.counts, previewCustomerSavedFilter: mocks.preview, saveCustomerSavedFilter: mocks.save, revertCustomerSavedFilter: mocks.revert, loadCustomerSavedPage: mocks.page,
  acceptCustomerSavedPlaces: vi.fn(), chooseCustomerSavedFilter: mocks.choose, loadCustomerKeptOutMatches: mocks.matches, loadCustomerKeptOutTags: mocks.tags,
}));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => mocks.wide.on }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));

import { CustomerMasterList, resetCustomerMasterListState } from "@/pages/CustomerMasterPage";
import { forgetKeptOutTags, KeptOutTag } from "./KeptOutTag";
import { SavedFilterClientDialog } from "./CustomerSavedFilters";

const row: CustomerListRow = {
  client_id: "id-1", client_code: "MKC-100001", household_code: null, primary_name: "Asha Shah", primary_phone: "919820054001", segment: "lead", lifecycle_stage: "lead", city: "Mumbai", community: null,
  first_source: "runo", first_seen_at: null, last_contacted_at: null, last_attempt_at: null, interaction_count: 0, successful_interaction_count: 0, next_follow_up_at: null,
};
const filter = (id: string, name: string, more = {}) => ({ id, name, shared: true, mine: true, owner: "Boss", keep_out: false, version: 3, locked: false, rule: { franchise: "all", cities: ["Pune"] }, keep_buyers: false, dated: false, problem: null, can_change: true, counting: null, fresh: 0, ...more });
const lists = { can_manage: true, deleted: [], filters: [filter("f1", "Bazaar", { keep_out: true }), filter("f2", "Doctors"), filter("f3", "My own", { shared: false }), filter("f4", "Secret", { locked: true, rule: undefined })] };
const options = { total: 90, cities: [{ value: "Pune", count: 8 }], communities: [], first_sources: [], segments: {}, import: [], kept_out: { clients: 30, hidden: 0, filters: [{ id: "f1", name: "Bazaar", clients: 30 }] } };
const lastRequest = () => mocks.list.mock.calls.at(-1)![0] as Record<string, unknown>;

beforeEach(() => {
  resetCustomerMasterListState(); forgetKeptOutTags();
  mocks.wide.on = true; mocks.access.permissions = { "customers.manage_saved_filters": true, "customers.export": true };
  mocks.list.mockResolvedValue({ total: 1, rows: [row] }); mocks.filters.mockResolvedValue(options); mocks.saved.mockResolvedValue(lists);
  mocks.counts.mockImplementation((ids: string[]) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, 30]))));
  mocks.preview.mockResolvedValue({ clients: 163, bought: 4, all_clients: 128245, after: 128082, after_keeping_buyers: 128086, sensitive: false, dated: false });
  mocks.save.mockResolvedValue(filter("f9", "New one")); mocks.revert.mockResolvedValue(filter("f2", "Doctors")); mocks.matches.mockResolvedValue([]); mocks.tags.mockResolvedValue({}); mocks.choose.mockResolvedValue(1);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const show = async () => { render(<CustomerMasterList onOpenClient={() => undefined} />); await screen.findByRole("link", { name: "Open Asha Shah" }); };
const search = (text: string) => fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: text } });
const menu = async () => { fireEvent.click(screen.getByRole("button", { name: "Saved filters" })); return screen.findByRole("button", { name: /^Doctors/ }); };

it("saves the search, says what will happen, and then shows it under its name", async () => {
  await show();
  expect(screen.queryByRole("button", { name: "Save this filter" })).toBeNull();
  search("zaveri");
  fireEvent.click(await screen.findByRole("button", { name: "Save this filter" }));
  const dialog = await screen.findByRole("dialog", { name: "Save this filter" });
  expect(await within(dialog).findByText("163 clients today. New clients that match will be added by themselves.")).toBeTruthy();
  expect(within(dialog).queryByLabelText("Keep them out of All clients")).toBeNull();
  fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "New one" } });
  fireEvent.click(within(dialog).getByLabelText("Everyone"));
  expect((within(dialog).getByLabelText("Keep them out of All clients") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(within(dialog).getByLabelText("Keep them out of All clients"));
  expect(within(dialog).getByTestId("keep-out-effect").textContent).toContain("All clients goes from 1,28,245 to 1,28,082.");
  expect((within(dialog).getByLabelText("No") as HTMLInputElement).checked).toBe(true);
  mocks.saved.mockResolvedValue({ ...lists, filters: [...lists.filters, filter("f9", "New one")] });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ name: "New one", request: expect.objectContaining({ q: "zaveri" }), shared: true, keep_out: true, keep_buyers: false, expect: 163 }));
  await waitFor(() => expect(lastRequest()).toMatchObject({ saved: ["f9"], query: "" }));
  expect(await screen.findByRole("button", { name: "Remove filter New one" })).toBeTruthy();
});

it("lets a person without the permission save only for themselves", async () => {
  mocks.access.permissions = {}; mocks.saved.mockResolvedValue({ ...lists, can_manage: false });
  await show(); search("zaveri");
  fireEvent.click(await screen.findByRole("button", { name: "Save this filter" }));
  expect((await screen.findByLabelText(/^Everyone/) as HTMLInputElement).disabled).toBe(true);
});

it("lists them with today's counts, uses one, adds a second, and leaves one out", async () => {
  await show();
  const doctors = await menu();
  await waitFor(() => expect(doctors.textContent).toContain("30"));
  expect(mocks.counts.mock.calls.flatMap((call) => call[0] as string[])).toEqual(["f1", "f2", "f3"]);
  expect(screen.getByRole("region", { name: "Only mine" }).textContent).toContain("My own");
  expect((screen.getByRole("button", { name: /^Secret/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Kept out of All clients until you choose it.")).toBeTruthy();
  fireEvent.click(doctors);
  await waitFor(() => expect(lastRequest()).toMatchObject({ saved: ["f2"] }));
  await menu(); fireEvent.click(await screen.findByLabelText("Tick Bazaar"));
  await waitFor(() => expect(lastRequest()).toMatchObject({ saved: ["f2", "f1"] }));
  fireEvent.click(screen.getByRole("button", { name: "More for Doctors" })); fireEvent.click(screen.getByRole("button", { name: "Leave out" }));
  await waitFor(() => expect(lastRequest()).toMatchObject({ saved: ["f1"], savedNot: ["f2"] }));
  expect(screen.getByRole("button", { name: "Remove filter Without Doctors" })).toBeTruthy();
});

it("offers Update and Save as new when something is put on top", async () => {
  await show(); fireEvent.click(await menu());
  await waitFor(() => expect(lastRequest()).toMatchObject({ saved: ["f2"] }));
  expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
  search("asha");
  fireEvent.click(await screen.findByRole("button", { name: "Update Doctors" }));
  await screen.findByRole("dialog", { name: "Update Doctors" });
  expect(mocks.preview).toHaveBeenLastCalledWith({ franchise: "all", cities: ["Pune"], q: "asha" }, "f2");
  expect(screen.getByRole("button", { name: "Save as new" })).toBeTruthy();
});

it("deletes with an undo, and says when nothing is saved", async () => {
  await show(); await menu();
  fireEvent.click(screen.getByRole("button", { name: "More for Doctors" })); fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByText(/No client was deleted/)).toBeTruthy();
  expect(mocks.revert).toHaveBeenCalledWith("f2", 3);
  mocks.saved.mockResolvedValue({ can_manage: true, filters: [], deleted: [] });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mocks.revert).toHaveBeenLastCalledWith("f2", 4, 3));
  expect(await screen.findByText("Search or filter, then press Save this filter.")).toBeTruthy();
});

it("says who is kept out, shows everyone, and names the filter that has more matches", async () => {
  mocks.matches.mockResolvedValue([{ id: "f1", name: "Bazaar", clients: 12 }]);
  await show();
  // One short phrase in the row of the count; the whole sentence is its tooltip.
  expect((await screen.findByTestId("kept-out")).textContent).toBe("30 kept out Show");
  expect(screen.getByTestId("kept-out").title).toBe("30 clients from Bazaar are kept out of this list.");
  expect(mocks.matches).not.toHaveBeenCalled();
  search("zaveri");
  fireEvent.click(await screen.findByRole("button", { name: "Show the 12 in Bazaar" }));
  await waitFor(() => expect(lastRequest()).toMatchObject({ query: "zaveri", saved: ["f1"] }));
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Show everyone/ }));
  await waitFor(() => expect(lastRequest()).toMatchObject({ showKeptOut: true }));
  await waitFor(() => expect(mocks.filters).toHaveBeenLastCalledWith("all", "main", true));
});

it("works as before on a database without saved filters", async () => {
  mocks.saved.mockRejectedValue(new Error("Could not find the function public.customer_saved_filters")); mocks.filters.mockResolvedValue({ ...options, kept_out: undefined });
  await show(); search("asha");
  await waitFor(() => expect(lastRequest()).toMatchObject({ query: "asha" }));
  expect(screen.queryByRole("button", { name: "Save this filter" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Saved filters" }));
  expect((await screen.findByRole("alert")).textContent).toContain("waiting for an update");
});

it("adds and removes ticked clients by hand", async () => {
  await show(); fireEvent.click(screen.getByLabelText("Tick Asha Shah"));
  fireEvent.click(await screen.findByRole("button", { name: "Add or remove" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to Bazaar" }));
  await waitFor(() => expect(mocks.choose).toHaveBeenCalledWith("f1", ["MKC-100001"], true));
  expect(await screen.findByText("1 client added to Bazaar.")).toBeTruthy();
});

it("does the same from one client's page, offering only what applies", async () => {
  mocks.tags.mockResolvedValue({ "MKC-100001": ["Bazaar"] });
  render(<SavedFilterClientDialog code="MKC-100001" name="Asha" onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove from Bazaar" }));
  await waitFor(() => expect(mocks.choose).toHaveBeenCalledWith("f1", ["MKC-100001"], false));
  expect(screen.queryByRole("button", { name: "Add to Bazaar" })).toBeNull();
});

it("tags kept-out clients with one read for the whole screen, and only main clients", async () => {
  mocks.tags.mockResolvedValue({ "MKC-1": ["Bazaar", null] });
  render(<><KeptOutTag code="MKC-1" /><KeptOutTag code="MKC-2" /><KeptOutTag code="MKC-1" /><KeptOutTag code="MKV-3" /></>);
  await waitFor(() => expect(screen.getAllByTestId("kept-out-tag").map((tag) => tag.textContent)).toEqual(["Bazaar, Kept out", "Bazaar, Kept out"]));
  expect(mocks.tags).toHaveBeenCalledTimes(1); expect(mocks.tags).toHaveBeenCalledWith(["MKC-1", "MKC-2"]);
});

it("keeps the menu inside the window wherever its button stands", async () => {
  await show();
  const button = screen.getByRole("button", { name: "Saved filters" });
  const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1280);
  const at = vi.spyOn(button.parentElement!, "getBoundingClientRect");
  const place = (left: number, right: number) => { at.mockReturnValue({ left, right, top: 200, bottom: 240, width: right - left, height: 40, x: left, y: 200, toJSON: () => ({}) }); fireEvent(window, new Event("resize")); };
  place(40, 180); await menu();
  const box = screen.getByRole("region", { name: "Saved filters" });
  const onScreen = (left: number) => left + Number.parseFloat(box.style.left);
  // At the left end, where it used to run out of the window; in the middle; at the right end.
  expect(onScreen(40)).toBe(12);
  place(700, 840); expect(onScreen(700)).toBe(840 - 416);
  place(1130, 1275); expect(onScreen(1130) + 416).toBe(1280 - 12);
  width.mockRestore();
});
