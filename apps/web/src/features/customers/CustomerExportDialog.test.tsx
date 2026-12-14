// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerTableField } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  fields: vi.fn(), table: vi.fn(), values: vi.fn(), start: vi.fn(), prepare: vi.fn(), rows: vi.fn(), finish: vi.fn(), history: vi.fn(),
  access: { permissions: { "customers.export": true } as Record<string, boolean> },
}));
vi.mock("./api", () => ({
  loadCustomerTableFields: mocks.fields, loadCustomerTable: mocks.table, loadCustomerTableValues: mocks.values,
  startCustomerExport: mocks.start, prepareCustomerExport: mocks.prepare, loadCustomerExportRows: mocks.rows,
  finishCustomerExport: mocks.finish, loadCustomerExportHistory: mocks.history,
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));

import { CustomerTableView, resetCustomerTableState } from "./CustomerTableView";

const fields: CustomerTableField[] = [
  { key: "name", label: "Name", card: "Customer", type: "text", filterable: true, sortable: true },
  { key: "phone", label: "Phone", card: "Customer", type: "text", filterable: true, sortable: false },
  { key: "city", label: "City", card: "Address", type: "text", filterable: true, sortable: true },
];
const tableRows = [
  { client_code: "MKC-100001", values: { name: "Asha Shah", phone: "919820054001", city: "Mumbai" } },
  { client_code: "MKC-100002", values: { name: "Ravi Mehta", phone: "919820054002", city: "Pune" } },
];
const downloaded: { name: string; blob: Blob }[] = [];
/** jsdom's Blob has no text(); FileReader reads it. */
const readBlob = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });

beforeEach(() => {
  resetCustomerTableState();
  window.localStorage.clear();
  downloaded.length = 0;
  mocks.access.permissions = { "customers.export": true };
  mocks.fields.mockResolvedValue(fields);
  mocks.values.mockResolvedValue([]);
  mocks.table.mockResolvedValue({ total: 120, offset: 0, limit: 50, rows: tableRows });
  mocks.start.mockResolvedValue({ id: "exp-1", name: "Mumbai list", total: 1, status: "preparing",
    columns: [{ key: "name", label: "Name", data_type: "text" }, { key: "phone", label: "Phone", data_type: "text" }] });
  mocks.prepare.mockResolvedValue({ prepared: 1, total: 1, done: true });
  mocks.rows.mockResolvedValue({ next: null, rows: [{ n: 1, client_code: "MKC-100001", name: "Asha Shah", phones: ["919820054001"], values: { name: "Asha Shah", phone: "919820054001" } }] });
  mocks.finish.mockResolvedValue(undefined);
  mocks.history.mockResolvedValue([]);
  let count = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => { downloaded.push({ name: "", blob }); return `blob:${++count}`; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { const last = downloaded.at(-1); if (last) last.name = this.download; });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); });

it("hides Export and the ticks without the permission", async () => {
  mocks.access.permissions = {};
  render(<CustomerTableView onOpenClient={vi.fn()} />);
  await screen.findByText("Asha Shah");
  expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Tick MKC-100001" })).toBeNull();
});

it("exports the ticked rows as a WhatsApp list", async () => {
  render(<CustomerTableView onOpenClient={vi.fn()} />);
  await screen.findByText("Asha Shah");
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick MKC-100001" }));
  expect(screen.getByText("1 ticked.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Export (1 ticked)" }));
  expect(await screen.findByRole("dialog", { name: "Export customers" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Only the 1 ticked customers" })).toHaveProperty("checked", true);
  fireEvent.click(screen.getByRole("button", { name: /WhatsApp list/ }));
  expect(screen.getByRole("checkbox", { name: /Only customers with a phone number \(always/ })).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Mumbai list" } });
  expect((screen.getByRole("button", { name: "Export 1 customers" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Why is this export needed/), { target: { value: "Diwali calling list" } });
  fireEvent.click(screen.getByRole("button", { name: "Export 1 customers" }));
  expect(await screen.findByText(/Downloaded mumbai-list-\d{4}-\d{2}-\d{2}\.csv: 1 customers, 1 rows\./)).toBeTruthy();
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({
    pick: { codes: ["MKC-100001"] }, columns: ["name"], name: "Mumbai list",
    settings: expect.objectContaining({ fileType: "whatsapp", onlyWithPhone: true, skipDoNotCall: true }),
  }));
  expect(mocks.rows).toHaveBeenCalledWith("exp-1", 0, 2000);
  expect(mocks.finish).toHaveBeenCalledWith("exp-1", 1);
  expect(await readBlob(downloaded[0]!.blob)).toContain("Asha Shah,+919820054001,91,9820054001,MKC-100001");
});

it("ticks every match with unticked exceptions and exports chosen columns as CSV", async () => {
  render(<CustomerTableView onOpenClient={vi.fn()} />);
  await screen.findByText("Asha Shah");
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick every customer on this page" }));
  fireEvent.click(screen.getByRole("button", { name: "Tick all 120 that match" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick MKC-100002" }));
  expect(screen.getByText("All 119 customers that match are ticked (1 unticked).")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Export (119 ticked)" }));
  await screen.findByRole("dialog", { name: "Export customers" });
  fireEvent.click(screen.getByRole("button", { name: /^CSV/ }));
  fireEvent.click(screen.getByRole("radio", { name: /Choose columns/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove City" }));
  expect((screen.getByRole("button", { name: "Export 119 customers" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Why is this export needed/), { target: { value: "Diwali calling list" } });
  fireEvent.click(screen.getByRole("button", { name: "Export 119 customers" }));
  await waitFor(() => expect(mocks.finish).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ pick: { exceptCodes: ["MKC-100002"] }, columns: ["name", "phone"], reason: "Diwali calling list" }));
  const text = await readBlob(downloaded[0]!.blob);
  expect(text).toContain("Customer code,Name,Phone");
  expect(text).toContain("MKC-100001,Asha Shah,+91 98200 54001");
});

it("clears ticks when the filter changes", async () => {
  render(<CustomerTableView onOpenClient={vi.fn()} />);
  await screen.findByText("Asha Shah");
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick MKC-100001" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Include data problems" }));
  await waitFor(() => expect(screen.queryByText("1 ticked.")).toBeNull());
});
