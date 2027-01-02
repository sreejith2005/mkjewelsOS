// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadMigrationTarget: vi.fn(), listFmsMigrations: vi.fn(), checkFmsMigration: vi.fn(), runFmsMigration: vi.fn(), retryFmsMigration: vi.fn(), undoFmsMigration: vi.fn(), getFmsMigration: vi.fn() }));
vi.mock("@jewelos/data/fms/migration", () => api);
import { FmsMigrationWorkspace } from "./FmsMigrationWorkspace";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const base = { key: "", name: "", type: "task", order: 0, formTemplateId: null, next: null, outcome: null, routes: [], fields: [] };
const target = { startMode: "manual", people: [{ id: "u1", name: "ZZQ ASHA", active: true }], steps: [{ ...base, key: "call", name: "Introduction Call", order: 1 }, { ...base, key: "won", name: "Sold", type: "end", order: 2, outcome: "won" }, { ...base, key: "lost", name: "Lost", type: "end", order: 3, outcome: "lost" }] };
const batch = { id: "b1", status: "ready", fileName: "old.csv", records: 2, rows: 2, createdAt: "2027-01-02T08:00:00Z", uploader: "Zzq", version: 1, counts: { new: 2 }, leftovers: 0, keptRows: 0 };
const show = () => render(<FmsMigrationWorkspace flow={{ id: "f1", name: "Orders", start_mode: "manual" } as never} onClose={() => undefined} onDone={() => undefined} onOpenRun={() => undefined} />);

it("reads a file, shows what it means, compares it and imports only after the last press", async () => {
  api.loadMigrationTarget.mockResolvedValue(target); api.listFmsMigrations.mockResolvedValue({ batches: [], mapping: null });
  api.checkFmsMigration.mockResolvedValue(batch); api.getFmsMigration.mockResolvedValue({ batch, items: [] });
  api.runFmsMigration.mockResolvedValueOnce({ ...batch, status: "running", counts: { new: 1, imported: 1 } }).mockResolvedValueOnce({ ...batch, status: "done", counts: { imported: 2 } });
  show();
  const input = screen.getByLabelText("Excel file of this FMS"); await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  const csv = "REFERENCE NUMBER,DATE,CUSTOMER NAME,ASSIGNED TO\nA-1,01/03/2026,Zzq One,ZZQ ASHA\nA-2,02/03/2026,Zzq Two,ZZQ ASHA\n";
  fireEvent.change(input, { target: { files: [Object.assign(new File([csv], "old.csv"), { arrayBuffer: () => Promise.resolve(new TextEncoder().encode(csv).buffer) })] } });
  fireEvent.click(await screen.findByRole("tab", { name: "4. Check" }));
  expect(screen.getByText("2 of 2 rows are accounted for.")).toBeTruthy();
  expect(api.checkFmsMigration).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Compare with JewelOS" }));
  const start = await screen.findByRole("button", { name: "Import 2 records" });
  expect(api.runFmsMigration).not.toHaveBeenCalled();
  expect(api.checkFmsMigration.mock.calls[0]![0]).toMatchObject({ flowId: "f1", rowCount: 2, records: [{ key: "A-1", state: { kind: "open", step: "call", person: "u1" } }, { key: "A-2" }] });
  fireEvent.click(start);
  expect(await screen.findByText("The migration is finished.")).toBeTruthy();
  expect(api.runFmsMigration).toHaveBeenCalledTimes(2);
});

it("undo asks for the word and says what stays", async () => {
  api.loadMigrationTarget.mockResolvedValue(target); api.listFmsMigrations.mockResolvedValue({ batches: [{ ...batch, status: "done", counts: { imported: 2 } }], mapping: null });
  api.undoFmsMigration.mockResolvedValue({ removed: 1, remaining: 0, kept: 1 });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  const confirm = screen.getByRole("button", { name: "Undo this migration" }) as HTMLButtonElement; expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Type UNDO/), { target: { value: "UNDO" } }); fireEvent.click(confirm);
  expect(await screen.findByText(/1 records were taken back\. 1 stay/)).toBeTruthy();
});
