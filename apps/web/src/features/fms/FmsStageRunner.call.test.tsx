// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { FmsStepCall } from "@jewelos/core";
const { loadFmsStepCall, confirmWork } = vi.hoisted(() => ({ loadFmsStepCall: vi.fn(), confirmWork: vi.fn() }));
vi.mock("./useFmsHandoffConfirmation", () => ({ useFmsHandoffConfirmation: () => ({ confirmWork, result: null, confirmation: null }) }));
vi.mock("@/features/forms/api", () => ({ signedFormFileUrl: vi.fn(), uploadFormFile: vi.fn() }));
vi.mock("@jewelos/data/fms/stepCall", () => ({ loadFmsStepCall }));
import { FmsStageRunner } from "./FmsStageRunner";
type Props = ComponentProps<typeof FmsStageRunner>;

const stage = { id: "call", fms_flow_id: "flow", stage_key: "call", name: "Call", sort_order: 1, step_type: "task", form_template_id: "form-1",
  planned_time_rule: { completionFormRequired: true } } as unknown as Props["definition"];
const form = { id: "form-1", name: "Call report", description: null, version: 1, sections: [], fields: [
  { key: "status", label: "STATUS", type: "select", sortOrder: 0, options: [{ value: "nc", label: "CALL NOT CONNECTED" }, { value: "go", label: "INTERESTED PROCEED TO NEXT STEP" }] },
  { key: "remark", label: "REMARK", type: "text", sortOrder: 1 }] } as unknown as Props["forms"][number];
const props: Props = {
  instance: { id: "instance", fms_flow_id: "flow", status: "active", assignment_version: 2 } as unknown as Props["instance"],
  stage: { id: "visit", fms_instance_id: "instance", fms_stage_id: "call", status: "in_progress", assigned_to: ["employee-a"], planned_datetime: null } as unknown as Props["stage"],
  instanceStages: [], definition: stage, definitions: [{ ...stage, id: "initial", stage_key: "initial", sort_order: 0 }, stage],
  checklist: [], evidence: [], users: [{ id: "employee-a", employee_name: "Employee A" }] as unknown as Props["users"], branches: [], departments: [], forms: [form],
  formOptions: { users: [], branches: [], departments: [], masters: [] },
  profile: { id: "employee-a", user_role: "staff" } as unknown as Props["profile"], onRefresh: async () => {},
};
const missed: FmsStepCall = { id: "c1", at: "2026-12-28T08:45:00Z", direction: "outbound", channel: "phone", answered: false, durationSeconds: 0, outcome: null, interest: null, notes: null, followUpAt: null, staff: null, answers: [] };
const status = () => (screen.getByLabelText(/STATUS/) as HTMLSelectElement).value;
const remark = () => (screen.getByLabelText(/REMARK/) as HTMLInputElement).value;
const comeBack = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
const open = async (user: ReturnType<typeof userEvent.setup>) => { render(<FmsStageRunner {...props} compact />); await user.click(screen.getByRole("button", { name: "Fill the form" })); };
beforeEach(() => { loadFmsStepCall.mockReset(); confirmWork.mockReset(); });
afterEach(cleanup);

it("opens the step's form with a call that was not answered, and saves it once the person submits", async () => {
  loadFmsStepCall.mockResolvedValue(missed);
  confirmWork.mockResolvedValue({ state: "successors_activated" });
  const user = userEvent.setup();
  await open(user);
  await waitFor(() => expect(status()).toBe("nc"));
  expect(loadFmsStepCall).toHaveBeenCalledWith("visit");
  expect(remark()).toBe("Called 28 Dec, 2:15 pm: not answered");
  expect(screen.getByText(/Filled from your call at 28 Dec, 2:15 pm/)).toBeTruthy();
  expect(confirmWork).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Submit form" }));
  await waitFor(() => expect(confirmWork).toHaveBeenCalledWith(expect.objectContaining({ answers: { status: "nc", remark: "Called 28 Dec, 2:15 pm: not answered" } })));
});

it("fills the open form when the person comes back from the call", async () => {
  loadFmsStepCall.mockResolvedValueOnce(null);
  const user = userEvent.setup();
  await open(user);
  await waitFor(() => expect(loadFmsStepCall).toHaveBeenCalledTimes(1));
  expect(status()).toBe("");
  loadFmsStepCall.mockResolvedValue(missed);
  await comeBack();
  await waitFor(() => expect(status()).toBe("nc"));
});

it("keeps what the person typed and fills the rest only when asked", async () => {
  loadFmsStepCall.mockResolvedValueOnce(null);
  const user = userEvent.setup();
  await open(user);
  await user.type(screen.getByLabelText(/REMARK/), "My own words");
  loadFmsStepCall.mockResolvedValue({ ...missed, staff: "Zzq Bina" });
  await comeBack();
  const fill = await screen.findByRole("button", { name: "Fill from the call" });
  expect([status(), remark()]).toEqual(["", "My own words"]);
  await user.click(fill);
  expect([status(), remark()]).toEqual(["nc", "My own words"]);
  expect(screen.queryByRole("button", { name: "Fill from the call" })).toBeNull();
  expect(screen.getByText(/Filled from Zzq Bina's call/)).toBeTruthy();
});

it("opens as before when there is no call, or it cannot be looked up", async () => {
  loadFmsStepCall.mockRejectedValue(new Error("offline"));
  const user = userEvent.setup();
  await open(user);
  await waitFor(() => expect(loadFmsStepCall).toHaveBeenCalled());
  expect([status(), remark()]).toEqual(["", ""]);
  expect(screen.queryByText(/Filled from/)).toBeNull();
  expect(screen.queryByText(/offline/)).toBeNull();
});
