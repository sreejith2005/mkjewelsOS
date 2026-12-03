// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchWorkSupervision: vi.fn(), recordSupervisionActivity: vi.fn() }));
vi.mock("@jewelos/data/users/processCoordinators", () => api);

import { TaskSupervision } from "./TaskSupervision";

const supervision = (canFollowUp: boolean) => ({
  canFollowUp, isSupervisor: canFollowUp, escalationOpen: false,
  supervisions: [
    { id: "s1", doer_id: "d1", doer_name: "Asha", coordinator_id: "c1", coordinator_name: "Priya", origin: "department", on_behalf_of_name: null, gap_reason: null, department_name: "CRM", assigned_at: "2026-12-01T05:00:00Z", ended_at: null, end_reason: null, active: true },
    { id: "s0", doer_id: "d1", doer_name: "Asha", coordinator_id: "c0", coordinator_name: "Ravi", origin: "department", on_behalf_of_name: null, gap_reason: null, department_name: "CRM", assigned_at: "2026-11-01T05:00:00Z", ended_at: "2026-12-01T05:00:00Z", end_reason: "doer_moved", active: false },
  ],
  activities: [],
});
const openPanel = () => {
  const details = screen.getByText("Process Coordinators").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("task supervision", () => {
  it("issues no request until opened", async () => {
    api.fetchWorkSupervision.mockResolvedValue(supervision(false));
    render(<TaskSupervision work={{ taskId: "t1" }} />);
    expect(api.fetchWorkSupervision).not.toHaveBeenCalled();
    openPanel();
    expect(await screen.findByText("Priya")).toBeTruthy();
    expect(api.fetchWorkSupervision.mock.calls[0]?.[0]).toEqual({ taskId: "t1" });
    expect(screen.getByText(/Earlier coordinators \(1\)/)).toBeTruthy();
  });

  it("offers no follow-up form to someone who is not supervising", async () => {
    api.fetchWorkSupervision.mockResolvedValue(supervision(false));
    render(<TaskSupervision work={{ stageId: "st1" }} />);
    openPanel();
    await screen.findByText("Priya");
    expect(screen.queryByRole("button", { name: "Save follow-up" })).toBeNull();
  });

  it("requires a remark to escalate and records the follow-up", async () => {
    api.fetchWorkSupervision.mockResolvedValue(supervision(true));
    api.recordSupervisionActivity.mockResolvedValue(1);
    render(<TaskSupervision work={{ taskId: "t1" }} />);
    openPanel();
    fireEvent.change(await screen.findByLabelText("Follow-up"), { target: { value: "escalate" } });
    const save = screen.getByRole("button", { name: "Save follow-up" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Remark (required)"), { target: { value: "Customer waiting 3 days" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.recordSupervisionActivity).toHaveBeenCalledWith({ taskId: "t1" }, expect.objectContaining({ action: "escalate", remark: "Customer waiting 3 days" })));
    expect(await screen.findByText("Escalated.")).toBeTruthy();
  });
});
