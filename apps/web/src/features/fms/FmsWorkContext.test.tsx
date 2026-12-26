// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FmsWorkContext } from "./FmsWorkContext";
const mocks = vi.hoisted(() => ({ load: vi.fn(), forms: vi.fn(), sign: vi.fn() }));
vi.mock("@jewelos/data/fms/work", () => ({ loadFmsWorkContext: mocks.load, loadFmsPreviousForms: mocks.forms, signedFmsContextFileUrl: mocks.sign }));
const context = { workflowName: "Enquiry", stageName: "Call", reference: "FMS-1", instructions: "Call the client", expectedResult: "Record the response", dueAt: null, assignedNames: ["Employee B"], titleTemplate: "", shortDescription: "", dueLabel: "Due", receivedFields: [], journey: [], nextCursor: null };
const field = { sourceStageKey: "initial", submissionId: "submission", formTemplateId: "form", formName: "Initial enquiry", formVersion: 1, field: { key: "client", label: "Client name", type: "text", sortOrder: 0 }, value: "Synthetic client" };
const group = { id: "visit-1", stageName: "Initial", visitNumber: 1, isInitial: true, submittedAt: null, submittedBy: "Employee A", fields: [field] };
beforeEach(() => { mocks.load.mockResolvedValue(context); mocks.forms.mockResolvedValue({ forms: [group], nextCursor: null }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });
describe("previous form details", () => {
  it("shows the work together with the questions, answers and their filler", async () => {
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage"><p>My form</p></FmsWorkContext>);
    expect(screen.queryByText("My form")).toBeNull();
    expect(await screen.findByText(/Client name/)).toBeTruthy();
    expect(screen.getByText("Synthetic client", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Employee A/)).toBeTruthy();
    expect(screen.getByText("My form")).toBeTruthy();
    // The opening card already named these; the page does not repeat them.
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Enquiry ");
    expect(text).not.toContain("FMS-1");
    expect(text).not.toContain("Employee B");
    expect(text).not.toContain("Your step");
    expect(mocks.forms).toHaveBeenCalledWith("instance", "stage");
  });
  it("retains loaded answers while paginating older forms", async () => {
    mocks.forms.mockResolvedValueOnce({ forms: [group], nextCursor: "10" }).mockResolvedValueOnce({ forms: [{ ...group, id: "visit-2", stageName: "Call", isInitial: false, fields: [{ ...field, value: "Older answer" }] }], nextCursor: null });
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage" />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Load earlier forms" }));
    expect(await screen.findByText("Older answer")).toBeTruthy();
    expect(screen.getByText("Synthetic client")).toBeTruthy();
    expect(mocks.forms).toHaveBeenLastCalledWith("instance", "stage", "10");
  });
  it("keeps the work closed on a failed context read and allows retry", async () => {
    mocks.forms.mockRejectedValueOnce(new Error("Unavailable"));
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage"><p>My form</p></FmsWorkContext>);
    const retry = await screen.findByRole("button", { name: "Retry form details" });
    expect(screen.queryByText("My form")).toBeNull();
    await userEvent.setup().click(retry);
    expect(await screen.findByText("My form")).toBeTruthy();
  });
  it("puts the employee's task first and shows every answer in plain words", async () => {
    const id = "00000000-0000-4000-8000-000000000009";
    const at = (key: string, label: string, type: string, value: unknown, extra: Record<string, unknown> = {}) => ({ ...field, field: { key, label, type, sortOrder: 0 }, value, ...extra });
    mocks.forms.mockResolvedValue({ nextCursor: null, forms: [{ ...group, submittedAt: "2026-10-22T09:00:00Z", fields: [
      field, at("visit", "Visit date", "date", "2026-10-21"), at("branch", "Branch", "branch_dropdown", id, { valueLabel: null }),
      at("a", "Budget", "text", null), at("b", "Occasion", "text", null), at("c", "Referral", "text", null),
    ] }] });
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage" />);
    expect(await screen.findByRole("heading", { name: /What you need to do/ })).toBeTruthy();
    expect(screen.getByText("Call the client")).toBeTruthy();
    expect(screen.getByText("21 Oct 2026")).toBeTruthy();
    expect(screen.getByText("No longer available")).toBeTruthy();
    expect(screen.getByText(/22 Oct 2026, 2:30 pm/)).toBeTruthy();
    expect(screen.getByText("3 questions were not answered")).toBeTruthy();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain(id);
    expect(text).not.toContain("[object Object]");
  });
  const answer = (key: string, label: string, type: string, value: string) => ({ ...field, field: { key, label, type, sortOrder: 0 }, value });
  const followUp = { id: "visit-2", stageName: "Follow-up 1", visitNumber: 1, isInitial: false, submittedAt: "2026-12-25T11:55:00Z", submittedBy: "Employee C",
    fields: [answer("status", "STATUS", "dropdown", "Interested"), answer("kind", "Type of remark", "dropdown", "General"), answer("remark", "Remarks", "textarea", "Wants a ring under 50,000. Call after 5.")] };

  it("puts the latest remark above the work on a phone, with everything else one tap away and the typed form kept", async () => {
    mocks.forms.mockResolvedValue({ forms: [group, followUp], nextCursor: null });
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage"><input aria-label="My answer" /></FmsWorkContext>);
    const latest = within(await screen.findByRole("region", { name: "Latest update" }));
    expect(latest.getByText("Follow-up 1")).toBeTruthy(); expect(latest.getByText("Interested")).toBeTruthy(); expect(latest.getByText(/Wants a ring under 50,000/)).toBeTruthy();
    expect(latest.queryByText("General")).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("My answer"), "typed");
    await user.click(latest.getByRole("button", { name: "See all 2" }));
    const all = within(screen.getByRole("dialog", { name: "What happened before" }));
    expect(all.getByText("Synthetic client")).toBeTruthy();
    await user.click(all.getByRole("button", { name: "Back to my work" }));
    expect((screen.getByLabelText("My answer") as HTMLInputElement).value).toBe("typed");
  });
  it("stands beside the work on a computer, with the remark an earlier step was finished with", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    mocks.load.mockResolvedValue({ ...context, journey: [{ id: "step", stageName: "Visit", status: "completed", employeeName: "Employee D", visitNumber: 1, completedAt: null, remark: "Came with her sister" }] });
    mocks.forms.mockResolvedValue({ forms: [group, followUp], nextCursor: null });
    render(<FmsWorkContext instanceId="instance" instanceStageId="stage"><p>My form</p></FmsWorkContext>);
    const before = within(await screen.findByRole("complementary", { name: "What happened before" }));
    expect(before.getByText("Came with her sister")).toBeTruthy(); expect(before.getByText(/Wants a ring under 50,000/)).toBeTruthy();
    expect(before.getByText("Follow-up 1").closest("details")!.open).toBe(true);
    expect(before.getByText("Initial enquiry").closest("details")!.open).toBe(false);
    expect(before.queryByText("My form")).toBeNull(); expect(screen.getByText("My form")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Latest update" })).toBeNull();
    vi.unstubAllGlobals();
  });
});
