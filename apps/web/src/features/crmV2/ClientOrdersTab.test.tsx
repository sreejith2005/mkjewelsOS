// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadCrmClientOrders: vi.fn() }));
vi.mock("@jewelos/data/customers/crmV2", () => api);
import { ClientOrdersTab } from "./ClientOrdersTab";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const order = (id: string, extra: object = {}) => ({ id, title: id, reference: "FMS-1", workflow: "Order to delivery", status: "active", branch: "Bandra", imported_at: "2026-12-26T08:00:00Z", completed_at: null,
  stage: "Process order by karigar", assignee: "Zzq Doer", due_at: "2027-01-04T08:00:00Z", late: false, can_open: true, values: [{ id: "c", label: "CATEGORY", value: "RINGS GOLD" }], ...extra });

describe("a client's orders (migration 0636)", () => {
  it("shows where each order is and opens the ones the person may open", async () => {
    api.loadCrmClientOrders.mockResolvedValueOnce({ total: 3, open: 1, rows: [order("ORD-1"), order("ORD-2", { status: "completed", stage: null, can_open: false })] })
      .mockResolvedValueOnce({ total: 3, open: 1, rows: [order("ORD-3", { status: "completed", stage: null, can_open: false })] });
    const navigate = vi.fn();
    render(<ClientOrdersTab clientCode="MKC-1" navigate={navigate} />);
    expect(await screen.findByText("3 orders, 1 open")).toBeTruthy();
    expect(screen.getByText("Process order by karigar")).toBeTruthy();
    expect(screen.getAllByText("RINGS GOLD")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "View order" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "View order" }));
    expect(navigate).toHaveBeenCalledWith("/tasks/fms?instance=ORD-1");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getByText("ORD-3")).toBeTruthy());
    expect(api.loadCrmClientOrders).toHaveBeenLastCalledWith("MKC-1", 2);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
  it("says when there are none, and retries after an error", async () => {
    api.loadCrmClientOrders.mockRejectedValueOnce(new Error("Network error")).mockResolvedValueOnce({ total: 0, open: 0, rows: [] });
    render(<ClientOrdersTab clientCode="MKC-1" navigate={() => undefined} />);
    expect(await screen.findByText("Network error")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /again|retry/i }));
    expect(await screen.findByText("No orders")).toBeTruthy();
  });
});
