// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerListFilterOptions, CustomerListPage, CustomerListRow } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ list: vi.fn(), filters: vi.fn(), clientPage: vi.fn(), places: vi.fn(), interactionPage: vi.fn(), timeline: vi.fn() }));
vi.mock("@/features/customers/api", () => ({
  CUSTOMER_LIST_PAGE_SIZE: 50,
  loadCustomerList: mocks.list, loadCustomerListFilters: mocks.filters, loadCustomerClientPage: mocks.clientPage,
  loadCustomerInteractionPage: mocks.interactionPage, loadCustomerTimeline: mocks.timeline,
  loadCustomerTableFields: () => Promise.resolve([]),
  loadCustomerDataSuggest: () => Promise.resolve({ text: "", words: [], values: [], index: null }), loadCustomerDataWords: () => Promise.resolve([]),
  loadCustomerDataCounts: () => Promise.resolve(null), loadCustomerDataWhy: () => Promise.resolve({}), loadCustomerFoundPlaces: mocks.places, loadCustomerFoundPlace: () => new Promise(() => undefined),
}));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => true }));

import { CustomerMasterPage as RoutedPage, resetCustomerMasterListState } from "./CustomerMasterPage";
import { resetCrmSessionState } from "@/features/customers/crmSessionReset";

const navigate = vi.fn();
/** The list address; the old prop is ignored so the earlier cases read unchanged. */
function CustomerMasterPage(_props: { onOpenCrm?: () => void }) { return <RoutedPage navigate={navigate} path="/crm/master" />; }

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes; }); return { promise, resolve }; }
const row = (name: string, code: string): CustomerListRow => ({
  client_id: code, client_code: code, household_code: "MKF-100001", primary_name: name, primary_phone: "919820000001", segment: "lead",
  lifecycle_stage: "engaged", city: "Mumbai", community: "JAIN", first_source: "runo", first_seen_at: "2026-11-01T05:30:00Z",
  last_contacted_at: null, last_attempt_at: "2026-11-02T06:30:00Z", interaction_count: 2, successful_interaction_count: 0, next_follow_up_at: null,
});
const pageOf = (rows: CustomerListRow[], total = rows.length): CustomerListPage => ({ total, rows });
const options: CustomerListFilterOptions = {
  total: 120, cities: [{ value: "Mumbai", count: 80 }, { value: "Pune", count: 40 }], communities: [{ value: "JAIN", count: 30 }],
  first_sources: [{ value: "runo", label: "Runo calling", count: 120 }], segments: { lead: 120 }, import: [],
};

beforeEach(() => {
  resetCustomerMasterListState();
  resetCrmSessionState();
  mocks.list.mockResolvedValue(pageOf([row("Asha Jain", "MKC-100001")], 120));
  mocks.filters.mockResolvedValue(options);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); });

it("lists customers with the total and works before the filter values arrive", async () => {
  const slow = deferred<CustomerListFilterOptions>(); mocks.filters.mockReturnValue(slow.promise);
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  expect(await screen.findByRole("link", { name: "Open Asha Jain" })).toBeTruthy();
  expect(screen.getByText("1–50 of 120")).toBeTruthy();
  expect(screen.getAllByText("Not reached").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Lead").length).toBeGreaterThan(0);
  await act(async () => slow.resolve(options));
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  expect(await screen.findByRole("option", { name: "Mumbai (80)" })).toBeTruthy();
});

it("keeps the list usable when the filter values fail to load", async () => {
  mocks.filters.mockRejectedValue(new Error("unavailable"));
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  expect(await screen.findByRole("link", { name: "Open Asha Jain" })).toBeTruthy();
  expect(screen.queryByText("unavailable")).toBeNull();
});

it("sends a chosen filter and returns to the first page", async () => {
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  fireEvent.click(screen.getByRole("button", { name: /Next/ }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ city: "" }), 1));
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  fireEvent.change(await screen.findByLabelText("City"), { target: { value: "Pune" } });
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ city: "Pune" }), 0));
  fireEvent.click(screen.getByRole("button", { name: "Remove filter Pune" }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ city: "" }), 0));
});

it("waits for typing to pause before searching", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  const calls = mocks.list.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: "98" } });
  fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: "9820" } });
  expect(mocks.list.mock.calls.length).toBe(calls);
  await act(async () => { vi.advanceTimersByTime(400); });
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ query: "9820" }), 0));
  expect(mocks.list.mock.calls.filter(([filters]) => (filters as { query: string }).query === "98").length).toBe(0);
});

it("drops an older response that arrives after a newer one", async () => {
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  const older = deferred<CustomerListPage>(); const newer = deferred<CustomerListPage>();
  mocks.list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  fireEvent.change(screen.getByLabelText("City"), { target: { value: "Pune" } });
  fireEvent.change(screen.getByLabelText("City"), { target: { value: "Mumbai" } });
  await act(async () => newer.resolve(pageOf([row("Newer Result", "MKC-100003")])));
  await act(async () => older.resolve(pageOf([row("Older Result", "MKC-100002")])));
  expect(screen.getByRole("link", { name: "Open Newer Result" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Open Older Result" })).toBeNull();
});

it("shows clients and leads apart with coloured tags and the place", async () => {
  mocks.list.mockResolvedValue(pageOf([{ ...row("Sara Khan", "MKC-100005"), segment: "buyer", city: null, place: "Dubai", tags: ["abroad", "store:Bandra"] }]));
  render(<CustomerMasterPage />);
  await screen.findByRole("link", { name: "Open Sara Khan" });
  for (const text of ["Client", "Abroad", "Bandra"]) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  expect(screen.getAllByText("Dubai").length).toBeGreaterThan(0);
  expect(screen.queryByText("No city")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Clients/ }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ segment: "buyer" }), 0));
});

it("offers the franchises only to someone who may read both, and shows each row's city when both are on screen", async () => {
  mocks.filters.mockResolvedValue({ ...options, franchises: [{ id: "f-mum", name: "Mumbai" }, { id: "f-ahd", name: "Ahmedabad" }], franchise_view: ["f-mum"] });
  mocks.list.mockResolvedValue(pageOf([{ ...row("Sara Khan", "MKC-100005"), franchise: "Ahmedabad" }]));
  render(<CustomerMasterPage />);
  // All franchises is first and chosen by default (owner 2026-11-28).
  const all = await screen.findByRole("button", { name: "All franchises" });
  expect(all.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getAllByRole("button", { pressed: false }).some((item) => item.textContent === "Mumbai")).toBe(true);
  await waitFor(() => expect(mocks.filters).toHaveBeenLastCalledWith("all"));
  expect((await screen.findAllByText("Ahmedabad", { selector: "span span" })).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Mumbai" }));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ franchise: "f-mum" }), 0));
  expect(screen.queryByText("Ahmedabad", { selector: "span span" })).toBeNull();
});

it("shows no franchise buttons to someone who reads one franchise", async () => {
  mocks.filters.mockResolvedValue({ ...options, franchises: [{ id: "f-mum", name: "Mumbai" }], franchise_view: ["f-mum"] });
  render(<CustomerMasterPage />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  expect(screen.queryByRole("group", { name: "Franchise" })).toBeNull();
});

it("opens a customer on their own page address", async () => {
  render(<CustomerMasterPage />);
  fireEvent.click(await screen.findByRole("link", { name: "Open Asha Jain" }));
  expect(navigate).toHaveBeenCalledWith("/crm/master/c/MKC-100001");
});

it("comes back to the same filters and page", async () => {
  const first = render(<CustomerMasterPage />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  fireEvent.change(await screen.findByLabelText("City"), { target: { value: "Pune" } });
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ city: "Pune" }), 0));
  first.unmount();
  mocks.list.mockClear();
  render(<CustomerMasterPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ city: "Pune" }), 0));
  expect(mocks.list).toHaveBeenCalledTimes(1);
});

it("shows a failed list load with a retry", async () => {
  mocks.list.mockRejectedValueOnce(new Error("Section access denied"));
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  expect(await screen.findByText("Section access denied")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("link", { name: "Open Asha Jain" })).toBeTruthy();
});

it("opens the CRM overview at /crm/master/overview, with the section bar, and a row opens the Client database filtered", async () => {
  mocks.list.mockResolvedValue(pageOf([], 7));
  render(<RoutedPage navigate={navigate} path="/crm/master/overview" />);
  expect(await screen.findByRole("heading", { name: "CRM overview" })).toBeTruthy();
  const bar = screen.getByRole("navigation", { name: "Client database pages" });
  expect(within(bar).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Clients", "Verified data"]);
  expect(within(bar).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
  await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ followUpDue: true }), 0));
  fireEvent.click(await screen.findByRole("button", { name: /^Follow-ups due/ }));
  expect(navigate).toHaveBeenLastCalledWith("/crm/master");
  cleanup();
  render(<RoutedPage navigate={navigate} path="/crm/master" />);
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ followUpDue: true }), 0));
});

it("shows Review duplicates to someone allowed even with nothing waiting, and Clean up data by permission", async () => {
  mocks.filters.mockResolvedValue({ ...options, duplicates_to_review: 0, same_name_to_review: 0, shared_phone_to_review: 0, can_view_data_quality: true });
  render(<CustomerMasterPage />);
  const bar = await screen.findByRole("navigation", { name: "Client database pages" });
  await waitFor(() => expect(bar.textContent).toContain("Review duplicates"));
  expect(bar.textContent).toContain("Clean up data");
  // The list itself no longer repeats the bar's buttons.
  expect(screen.queryByRole("button", { name: /Review duplicates/ })).toBeNull();
  expect(screen.queryByRole("link", { name: "Table view" })).toBeNull();
});

it("reads the filter counts once when the bar and the list need the same franchise", async () => {
  render(<CustomerMasterPage />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  await waitFor(() => expect(mocks.filters).toHaveBeenCalled());
  expect(mocks.filters).toHaveBeenCalledTimes(1);
});

it("tells a try that did not reach the customer apart from a reached contact", async () => {
  mocks.list.mockResolvedValue(pageOf([{ ...row("Asha Jain", "MKC-100001"), last_contacted_at: "2026-10-01T05:30:00Z", last_attempt_at: "2026-11-02T06:30:00Z", next_follow_up_at: "2020-01-01T05:30:00Z" }]));
  render(<CustomerMasterPage />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  expect(screen.getAllByText(/^Tried /).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/^Overdue · /).length).toBeGreaterThan(0);
});

it("keeps data problems out until Include data problems is ticked, and marks them", async () => {
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  expect(mocks.list).toHaveBeenLastCalledWith(expect.not.objectContaining({ includeDataProblems: true }), 0);
  mocks.list.mockResolvedValueOnce({ ...pageOf([{ ...row("Wrong Number Person", "MKC-100009"), data_problems: ["wrong_number"] }]), data_problem_total: 1 });
  fireEvent.click(screen.getByLabelText(/Include data problems/));
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ includeDataProblems: true }), 0));
  expect(await screen.findByText("Data problem: Wrong number (wrong person)")).toBeTruthy();
  expect(screen.getByText("(1 shown)")).toBeTruthy();
});

it("opens Found in beside the list, and a switched-off place reaches the list with a chip and Undo", async () => {
  mocks.places.mockResolvedValue({ total: 120, lines: [{ term: 0, place: "email", label: "Email", clients: 80, only: 70, on: true, sources: [] }, { term: 0, place: "name", label: "Name", clients: 50, only: 40, on: true, sources: [] }] });
  render(<CustomerMasterPage onOpenCrm={() => undefined} />);
  await screen.findByRole("link", { name: "Open Asha Jain" });
  expect(screen.queryByRole("button", { name: "Found in" })).toBeNull();
  const box = screen.getByLabelText("Search all data");
  fireEvent.change(box, { target: { value: "zqexpo" } }); fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.click(await screen.findByRole("button", { name: "Found in" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Email" }));
  expect(await screen.findByText("1 place off")).toBeTruthy();
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)![0].dataTerms[0].off).toEqual([{ place: "email", label: "Email" }]));
  fireEvent.click(screen.getByRole("switch", { name: "Name" }));
  expect(await screen.findByText("2 places off")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo the last switch" }));
  expect(await screen.findByText("1 place off")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo the last switch" }));
  await waitFor(() => expect(screen.queryByText(/places? off/)).toBeNull());
  expect(mocks.list.mock.calls.at(-1)![0].dataTerms[0].off).toBeUndefined();
});
