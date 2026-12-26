// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ revert: vi.fn(), history: vi.fn() }));
vi.mock("./api", () => ({ revertCustomerEdit: mocks.revert, loadCustomerEditHistory: mocks.history }));

import { CustomerEditHistoryPanel } from "./CustomerEditHistoryPanel";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("lists corrections and undoes one", async () => {
  mocks.history.mockResolvedValue({ version: 4, items: [
    { id: "m1", kind: "field", field: "address", label: "Address", from: "Old flat, Thane", to: "Flat 12", cleared: false, sheet_value: "Old flat, Thane",
      reason: "Called", by: "Boss", at: "2026-12-12T10:00:00Z", in_force: true, reverted_at: null, reverted_by: null, can_undo: true },
  ] });
  mocks.revert.mockResolvedValue({ version: 5 });
  const onChanged = vi.fn();
  render(<CustomerEditHistoryPanel clientCode="MKC-100001" onChanged={onChanged} refresh={0} />);
  expect(await screen.findByText("Why: Called")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Use the sheet value again/ }));
  await waitFor(() => expect(mocks.revert).toHaveBeenCalledWith("m1", 4));
  expect(onChanged).toHaveBeenCalled();
});

it("tells a removed and a confirmed value apart, each with its own undo", async () => {
  const item = { label: "Occupation", field: "occupation", cleared: false, sheet_value: null, reason: null, by: "Boss", at: "2026-12-26T10:00:00Z", in_force: true, reverted_at: null, reverted_by: null, can_undo: true };
  mocks.history.mockResolvedValue({ version: 7, items: [{ ...item, id: "d1", kind: "removed", from: "B.Com pass", to: null }, { ...item, id: "d2", kind: "final", from: null, to: "CFA" }] });
  mocks.revert.mockResolvedValue({ version: 8 });
  render(<CustomerEditHistoryPanel clientCode="MKC-100001" onChanged={vi.fn()} refresh={0} />);
  expect((await screen.findByText("B.Com pass")).closest("p")!.textContent).toBe("Removed B.Com pass");
  expect(screen.getByText("CFA").closest("p")!.textContent).toBe("Confirmed as final: CFA");
  expect(screen.getByRole("button", { name: "Take back the confirmation" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Bring back" }));
  await waitFor(() => expect(mocks.revert).toHaveBeenCalledWith("d1", 7));
});
