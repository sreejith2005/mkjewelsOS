// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListFilters, type CustomerTableField } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ start: vi.fn(), prepare: vi.fn(), rows: vi.fn(), finish: vi.fn(), history: vi.fn(), counts: vi.fn(), prefs: vi.fn() }));
vi.mock("./api", () => ({
  startCustomerExport: mocks.start, prepareCustomerExport: mocks.prepare, loadCustomerExportRows: mocks.rows, finishCustomerExport: mocks.finish, loadCustomerExportHistory: mocks.history,
  loadCustomerFieldCounts: mocks.counts, loadCustomerViewPrefs: mocks.prefs, saveCustomerColumnSets: vi.fn(),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: { permissions: {} } }) }));

import { CustomerExportDialog, exportErrorText, type CustomerTick } from "./CustomerExportDialog";
import { clearCrmSession } from "./crmSession";

const fields: CustomerTableField[] = [
  { key: "name", label: "Name", card: "Customer", type: "text", filterable: true, sortable: true },
  { key: "phone", label: "Phone", card: "Customer", type: "text", filterable: true, sortable: false },
  { key: "client_code", label: "Customer code", card: "Customer", type: "text", filterable: true, sortable: true },
  { key: "city", label: "City", card: "Address", type: "text", filterable: true, sortable: true },
  { key: "occupation", label: "Occupation", card: "Personal", type: "text", filterable: true, sortable: true },
];
const downloaded: { name: string; blob: Blob }[] = [];
/** jsdom's Blob has no text(); FileReader reads it. */
const readBlob = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
const row = (n: number, name: string) => ({ n, client_code: `MKC-10000${n}`, name, phones: [`91982005400${n}`], values: { name, phone: `91982005400${n}`, city: "Mumbai", occupation: null } });

beforeEach(() => {
  window.localStorage.clear(); clearCrmSession();
  downloaded.length = 0;
  mocks.counts.mockResolvedValue({ total: 787, counts: { occupation: 212 } }); mocks.prefs.mockResolvedValue({}); mocks.history.mockResolvedValue([]);
  mocks.start.mockImplementation(({ columns }: { columns: string[] }) => Promise.resolve({ id: "exp-1", name: "Diwali", total: 2, status: "preparing", columns: fields.filter((field) => columns.includes(field.key)).map((field) => ({ key: field.key, label: field.label, data_type: field.type })) }));
  mocks.prepare.mockResolvedValue({ prepared: 2, total: 2, done: true });
  mocks.rows.mockResolvedValue({ next: null, rows: [row(1, "Asha Shah"), row(2, "Ravi Mehta")] });
  mocks.finish.mockResolvedValue(undefined);
  let count = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => { downloaded.push({ name: "", blob }); return `blob:${++count}`; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { const last = downloaded.at(-1); if (last) last.name = this.download; });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); });

const show = (extra: { filters?: Partial<CustomerListFilters>; tick?: CustomerTick; total?: number; columns?: string[] } = {}) => render(
  <CustomerExportDialog columns={extra.columns ?? ["city"]} fields={fields} filters={{ ...EMPTY_CUSTOMER_LIST_FILTERS, ...extra.filters }} onClose={vi.fn()} tick={extra.tick ?? { mode: "none" }} total={extra.total ?? 787} />);
const reason = (text = "Diwali calling list") => fireEvent.change(screen.getByRole("textbox", { name: /Why is this export needed/ }), { target: { value: text } });
const change = (what: string) => fireEvent.click(screen.getByRole("button", { name: `Change ${what}` }));
const exportButton = () => screen.getByRole("button", { name: /^Export \d/ }) as HTMLButtonElement;

it("opens ready: everyone in the list, the columns on screen and Excel; only the reason is asked for", async () => {
  show();
  expect(screen.getByTestId("export-summary").textContent).toBe("787 clients · 4 columns · Excel");
  expect(exportButton().disabled).toBe(true);
  reason();
  expect(exportButton().disabled).toBe(false);
  fireEvent.click(exportButton());
  expect(await screen.findByText(/^Downloaded diwali-\d{4}-\d{2}-\d{2}\.xlsx: 2 clients, 2 rows\./)).toBeTruthy();
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ pick: {}, columns: ["name", "phone", "city"], reason: "Diwali calling list", proof: false, settings: expect.objectContaining({ fileType: "xlsx", skipDoNotCall: true }) }));
  expect(mocks.finish).toHaveBeenCalledWith("exp-1", 2);
});

it("writes Name and Phone first and the Client ID last, with every column with data in four presses", async () => {
  show();
  reason();
  change("file"); fireEvent.click(screen.getByRole("button", { name: /^CSV/ }));
  change("columns");
  fireEvent.click(await screen.findByRole("button", { name: /All with data\s*3/ }));
  fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.finish).toHaveBeenCalled());
  const text = await readBlob(downloaded[0]!.blob);
  expect(text.split("\r\n").slice(0, 2).map((line) => line.replace("\uFEFF", ""))).toEqual(["Name,Phone,Occupation,Client ID", "Asha Shah,+91 98200 54001,,MKC-100001"]);
});

it("never offers the locked columns, and keeps them for an old export used again", async () => {
  mocks.history.mockResolvedValue([{ id: "old", name: "Old list", purpose: "file", file_type: "csv", customers: 5, file_rows: 5, status: "downloaded", requested_at: "2026-12-01T10:00:00Z", requested_by: "Someone", mine: false,
    request: { skip_do_not_call: true }, columns: ["client_code", "occupation"], options: { phone_style: "digits" } }]);
  show();
  change("columns");
  for (const name of ["Name", "Phone", /^Customer code/]) expect(screen.queryByRole("checkbox", { name })).toBeNull();
  expect(screen.getByText("Always last")).toBeTruthy();
  change("recent exports");
  fireEvent.click(await screen.findByRole("button", { name: "Use these settings" }));
  reason(); fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.finish).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ columns: ["name", "phone", "occupation"] }));
  expect((await readBlob(downloaded[0]!.blob)).split("\r\n")[0]).toBe("Name,Phone,Occupation,Client ID");
});

it("offers the person's own last reasons as one press", async () => {
  mocks.history.mockResolvedValue([{ id: "a", mine: true, reason: "Monthly report", columns: [], options: {}, request: {}, file_type: "xlsx", customers: 1, requested_at: "2026-12-01T10:00:00Z", requested_by: "A", name: "x", purpose: "file", status: "downloaded" }, { id: "b", mine: true, reason: "Monthly report", columns: [], options: {}, request: {}, file_type: "xlsx", customers: 1, requested_at: "2026-12-01T10:00:00Z", requested_by: "A", name: "x", purpose: "file", status: "downloaded" }, { id: "c", mine: false, reason: null, columns: [], options: {}, request: {}, file_type: "xlsx", customers: 1, requested_at: "2026-12-01T10:00:00Z", requested_by: "A", name: "x", purpose: "file", status: "downloaded" }]);
  show();
  const last = await screen.findByRole("group", { name: "Your last reasons" });
  expect(within(last).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(within(last).getByRole("button", { name: "Monthly report" }));
  expect(exportButton().disabled).toBe(false);
});

it("adds where the search was found, never empty, in smaller batches", async () => {
  const filters = { dataTerms: [{ mode: "text", q: "ahmednagar" }] } as unknown as Partial<CustomerListFilters>;
  mocks.rows.mockResolvedValue({ next: null, rows: [row(1, "Asha Shah"), row(2, "Ravi Mehta")], proof: { "MKC-100001": { level: "confirmed", strength: "other_name", lines: [
    { scope: "current", field: "City", value: "AHILYANAGAR", marks: [], how: "another_name", of: "Ahmednagar", strength: "other_name", source: "Walk-in form", at: null }] } } });
  show({ filters });
  expect(screen.getByRole("checkbox", { name: /Add where it was found/ })).toHaveProperty("checked", true);
  expect(screen.getByTestId("export-summary").textContent).toBe("787 clients · 8 columns · Excel");
  change("file"); fireEvent.click(screen.getByRole("button", { name: /^CSV/ }));
  reason(); fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.finish).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ proof: true }));
  expect(mocks.rows).toHaveBeenCalledWith("exp-1", 0, 100);
  const lines = (await readBlob(downloaded[0]!.blob)).split("\r\n");
  expect(lines[0]).toBe("Name,Phone,City,Match,Found in,What is written,Source,Client ID");
  expect(lines[1]).toContain("City,AHILYANAGAR · another name of Ahmednagar,Walk-in form,MKC-100001");
  expect(lines[2]).toContain("No longer matches,Changed since the search");
});

it("exports the ticked clients as a WhatsApp list, unchanged", async () => {
  show({ tick: { mode: "some", codes: ["MKC-100001", "MKC-100002"] } });
  expect(screen.getByTestId("export-summary").textContent).toContain("2 ticked clients");
  change("file"); fireEvent.click(screen.getByRole("button", { name: /WhatsApp list/ }));
  change("who");
  expect(screen.getByRole("checkbox", { name: /Only clients with a phone number \(always/ })).toHaveProperty("disabled", true);
  reason(); fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.finish).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ pick: { codes: ["MKC-100001", "MKC-100002"] }, columns: ["name"], settings: expect.objectContaining({ fileType: "whatsapp", onlyWithPhone: true }) }));
  const text = await readBlob(downloaded[0]!.blob);
  expect(text).toContain("Name,Phone,Country code,Number,Customer code");
  expect(text).toContain("Asha Shah,+919820054001,91,9820054001,MKC-100001");
});

it("sends the unticked ones of an everyone tick", async () => {
  show({ tick: { mode: "all", except: ["MKC-100002"] }, total: 120 });
  expect(screen.getByTestId("export-summary").textContent).toContain("119 clients");
  reason(); fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ pick: { exceptCodes: ["MKC-100002"] } })));
});

it("says what went wrong in plain words, keeps every choice, and retries with one press", async () => {
  mocks.rows.mockRejectedValueOnce(new Error("Failed to fetch"));
  show();
  change("file"); fireEvent.click(screen.getByRole("button", { name: /^CSV/ }));
  reason(); fireEvent.click(exportButton());
  expect(await screen.findByText(/The connection dropped/)).toBeTruthy();
  expect(screen.getByTestId("export-summary").textContent).toContain("CSV");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/^Downloaded .*\.csv/)).toBeTruthy();
});

it("asks again in smaller batches when the database is too slow", async () => {
  // Exactly what the app gets: databaseFetch words the database's own message anew (2026-12-26: it was not recognised).
  mocks.rows.mockRejectedValueOnce({ code: "57014", message: "The request took too long. Please try again in a moment.", details: null, hint: null });
  mocks.rows.mockRejectedValueOnce(new Error("The request took too long. Please try again in a moment."));
  mocks.rows.mockResolvedValueOnce({ next: 1, rows: [row(1, "Asha Shah")] }).mockResolvedValueOnce({ next: null, rows: [row(2, "Ravi Mehta")] });
  show(); reason(); fireEvent.click(exportButton());
  expect(await screen.findByText(/^Downloaded .*2 clients, 2 rows/)).toBeTruthy();
  // Shrinks until it is answered, goes on from there, and never asks for the size that failed again.
  expect(mocks.rows.mock.calls.map((call) => call.slice(1))).toEqual([[0, 2000], [0, 500], [0, 125], [1, 125]]);
});

it("stops when asked, without a file", async () => {
  let release!: (value: unknown) => void;
  mocks.rows.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  show(); reason(); fireEvent.click(exportButton());
  await waitFor(() => expect(mocks.rows).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  release({ next: 2000, rows: [row(1, "Asha Shah")] });
  await waitFor(() => expect(exportButton()).toBeTruthy());
  expect(downloaded).toHaveLength(0);
  expect(mocks.finish).not.toHaveBeenCalled();
});

it("points to CSV before starting when Excel cannot hold it", () => {
  show({ total: 190_000, columns: ["city", "occupation"], filters: {} });
  reason();
  expect(exportButton().disabled).toBe(false);
  cleanup();
  show({ total: 900_000 });
  reason();
  expect(exportButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Use CSV" }));
  expect(screen.getByTestId("export-summary").textContent).toContain("CSV");
  expect(exportButton().disabled).toBe(false);
});

it("puts database wording into plain words", () => {
  expect(exportErrorText(new Error("cannot pass more than 100 arguments to a function"))).toContain("waiting for an update");
  expect(exportErrorText(new Error("Invalid string length"))).toContain("CSV");
  expect(exportErrorText(new Error("An export holds up to 250 columns"))).toBe("An export holds up to 250 columns");
});

it("promises the number that will be in the file: Do not call is taken off", async () => {
  mocks.counts.mockResolvedValue({ total: 787, counts: { do_not_call: 7 } });
  show();
  await waitFor(() => expect(screen.getByTestId("export-summary").textContent).toContain("780 clients"));
  change("who");
  fireEvent.click(screen.getByRole("checkbox", { name: /Do not call/ }));
  expect(screen.getByTestId("export-summary").textContent).toContain("787 clients");
});

it("names the places that were off in the file, and an old export brings its search back with them", async () => {
  const off = [{ place: "email", label: "Email", source: "Runo calling" }];
  mocks.history.mockResolvedValue([{ id: "old", name: "Expo list", purpose: "file", file_type: "csv", customers: 5, file_rows: 5, status: "downloaded", requested_at: "2026-12-01T10:00:00Z", requested_by: "Someone", mine: true, reason: "Calling list",
    request: { data: [{ q: "zqexpo", off }], sort: "best", franchise: "all" }, columns: ["city"], options: {} }]);
  const onFilters = vi.fn();
  render(<CustomerExportDialog columns={["city"]} fields={fields} filters={EMPTY_CUSTOMER_LIST_FILTERS} onClose={vi.fn()} onFilters={onFilters} tick={{ mode: "none" }} total={5} />);
  change("recent exports");
  fireEvent.click(await screen.findByRole("button", { name: "Use its search too" }));
  expect(onFilters.mock.calls[0]![0]).toMatchObject({ sort: "best", dataTerms: [{ mode: "like", q: "zqexpo", off }] });
});
