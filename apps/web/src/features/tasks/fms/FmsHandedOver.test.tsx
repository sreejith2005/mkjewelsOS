// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FmsHandedOver } from "./FmsHandedOver";

const api = vi.hoisted(() => ({ loadFmsHandedOver: vi.fn() }));
vi.mock("@jewelos/data/fms/handedOver", () => api);
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: vi.fn() }));
afterEach(cleanup);

const record = { instanceId: "i1", formTemplateId: "f1", workflowName: "Instagram", stageName: "Proposal", reference: "R1", dueAt: null, overdue: false, assignees: ["Sales Person"] };

describe("Handed over FMS work", () => {
  it("offers filling only where the server allows it and opens the exact step", async () => {
    api.loadFmsHandedOver.mockResolvedValue({ total: 2, records: [{ ...record, instanceStageId: "s1", name: "Marked client", canFill: true }, { ...record, instanceStageId: "s2", name: "Other client", canFill: false }] });
    const onNavigate = vi.fn();
    render(<FmsHandedOver actorId="a" tenantId="t" onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fill for them" }));
    expect(onNavigate.mock.calls[0]?.[0]).toContain("s1");
    expect(screen.getAllByRole("button", { name: "View" })).toHaveLength(1);
    expect(screen.getAllByText("With Sales Person")).toHaveLength(2);
  });
});
