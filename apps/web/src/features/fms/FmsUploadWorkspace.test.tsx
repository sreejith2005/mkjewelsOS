// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getFmsUploadBatch: vi.fn(), listFmsUploadBatches: vi.fn(), appendFmsUpload: vi.fn(), beginFmsUpload: vi.fn(),
  confirmFmsUpload: vi.fn(), listFmsUploadRecords: vi.fn(), prepareFmsUpload: vi.fn(), retryFmsUpload: vi.fn() }));
vi.mock("@jewelos/data/fms/upload", () => api);
import { FmsUploadWorkspace } from "./FmsUploadWorkspace";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("a total shows only its own rows, and all of them when pressed again (0635)", async () => {
  const counts = { new: 0, started: 2, invalid: 1 };
  const rows = [{ row: 1, status: "started", detail: "", reference: "", values: [] }, { row: 7, status: "invalid", detail: "Invalid date for DELIVERY DATE · WORK ORDER NO ZZQ-7", reference: "", values: [] }];
  api.listFmsUploadBatches.mockResolvedValue([{ id: "b1", status: "done", counts, total: 3, name: "orders.xlsx", uploader: "Zzq", createdAt: "2026-12-26T08:00:00Z", version: 1 }]);
  api.getFmsUploadBatch.mockImplementation((_id: string, status: string) => Promise.resolve({ id: "b1", status: "done", counts, total: 3, mayWrite: true, rows: rows.filter((row) => !status || row.status === status) }));
  render(<FmsUploadWorkspace flow={{ id: "f1", name: "Orders" } as never} onClose={() => undefined} onOpenRun={() => undefined} schema={{ fields: [] }} view="history" />);
  fireEvent.click(await screen.findByRole("button", { name: "orders.xlsx" }));
  const total = await screen.findByRole("button", { name: /^Invalid records/ });
  expect(screen.getByText("Data row 1")).toBeTruthy();
  fireEvent.click(total);
  await waitFor(() => expect(screen.queryByText("Data row 1")).toBeNull());
  expect(api.getFmsUploadBatch).toHaveBeenLastCalledWith("b1", "invalid", 0);
  expect(screen.getByText(/ZZQ-7/)).toBeTruthy();
  expect(total.getAttribute("aria-pressed")).toBe("true");
  expect((screen.getByLabelText("Row status") as HTMLSelectElement).value).toBe("invalid");
  fireEvent.click(total);
  await waitFor(() => expect(screen.getByText("Data row 1")).toBeTruthy());
  // Nothing to show: not a button to press.
  expect((screen.getByRole("button", { name: /^Valid new records/ }) as HTMLButtonElement).disabled).toBe(true);
});
