// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChecklistDraft, ChecklistPage, ChecklistStep } from "@jewelos/core";
import { fetchChatPage } from "@jewelos/data";
import { applyChecklist, copyChecklist, dropChecklist, fetchChecklistPage, fetchSopDocuments, makeChecklist, saveChecklist, tryChecklist } from "@jewelos/data/recordingChecklist";
import { SopView } from "./SopView";

vi.mock("@jewelos/data", () => ({ WorkspaceError: class extends Error {}, fetchChatPage: vi.fn() }));
vi.mock("@jewelos/data/recordingChecklist", () => ({ fetchChecklistPage: vi.fn(), fetchSopDocuments: vi.fn(), makeChecklist: vi.fn(async () => undefined), saveChecklist: vi.fn(async () => 2), dropChecklist: vi.fn(async () => undefined), copyChecklist: vi.fn(async () => "d"), tryChecklist: vi.fn(async () => undefined), applyChecklist: vi.fn(async () => 3) }));
const step = (key: string, label: string, more: Partial<ChecklistStep> = {}): ChecklistStep => ({ key, label, must: false, how: "recording", when: null, source: { document_id: "g", version_id: "v", title: "Greeting SOP", heading: "Welcome", text: `Line of ${label}` }, ...more });
const draft = (more: Partial<ChecklistDraft> = {}): ChecklistDraft => ({ id: "d1", revision: 1, state: "ready", error: null, sources: [{ document_id: "g", title: "Greeting SOP" }], trials: [], areas: [{ label: "Welcome", steps: [step("warm", "Welcomed warmly", { must: true }), step("water", "Offered water", { how: "manager" })] }, { label: "Price", steps: [step("agree", "Agreed first", { when: "when the price is called high" })] }], ...more });
const page = (more: Partial<ChecklistPage> = {}): ChecklistPage => ({ can_manage: true, can_use: true, draft: null, active: { version: 2, since: "2027-01-01T10:00:00Z", sources: [], areas: [{ label: "Old", steps: [step("warm", "Welcomed", { source: null }), step("bye", "Said goodbye", { source: null })] }] }, ...more });
const open = async (value: ChecklistPage) => { vi.mocked(fetchChecklistPage).mockResolvedValue(value); const navigate = vi.fn(); render(<SopView navigate={navigate} />); await screen.findByRole("heading", { name: "SOP" }); return navigate; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { vi.spyOn(window, "confirm").mockReturnValue(true); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

it("shows everybody the checklist in use with its sentences, and nothing to change", async () => {
  await open(page({ can_manage: false, can_use: false, active: { version: 3, since: null, sources: [{ title: "Greeting SOP", newer: true, gone: false }], areas: draft().areas } }));
  expect(screen.getByText("Welcomed warmly")).toBeTruthy(); expect(screen.getByText("Must")).toBeTruthy(); expect(screen.getByText("Manager looks")).toBeTruthy(); expect(screen.getByText(/Line of Agreed first/)).toBeTruthy(); expect(screen.getByText("when the price is called high")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull(); expect(screen.queryByText(/Changed in Ask Kiara/)).toBeNull();
});
it("makes a checklist from the documents of Ask Kiara, Sales first, without an upload", async () => {
  vi.mocked(fetchSopDocuments).mockResolvedValue([{ id: "a", title: "GST", departments: ["ACCOUNTS"], words: 9, updated_at: "", in_use: false }, { id: "g", title: "Greeting SOP", departments: ["SALES"], words: 9, updated_at: "", in_use: false }, { id: "e", title: "For all", departments: [], words: 9, updated_at: "", in_use: false }]);
  const navigate = await open(page()); press("Documents"); await screen.findByText("Greeting SOP"); expect(screen.getAllByRole("heading", { level: 2 })[0]!.textContent).toBe("SALES"); expect(document.querySelector("input[type=file]")).toBeNull();
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Greeting SOP" }).checked).toBe(true); expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "GST" }).checked).toBe(false); fireEvent.click(screen.getByRole("checkbox", { name: "For all" }));
  press("Add or change in Ask Kiara"); expect(navigate).toHaveBeenCalledWith("/ask-kiara?tab=knowledge"); press("Make checklist from 2"); await waitFor(() => expect(makeChecklist).toHaveBeenCalledWith(["g", "e"]));
});
it("says that it is being made, and why it was not", async () => {
  await open(page({ draft: draft({ state: "making", areas: [] }) })); expect(screen.getByText("Reading 1 document…")).toBeTruthy(); cleanup();
  await open(page({ draft: draft({ state: "failed", error: "too_long", areas: [] }) })); expect(screen.getByText("The answer was too long. Choose fewer documents.")).toBeTruthy();
});
it("shows what is new, changed and gone, and saves edits before they can be used", async () => {
  await open(page({ draft: draft() })); expect(screen.getByText("3 steps from 1 documents. 2 new, 1 changed.")).toBeTruthy(); expect(screen.getByText("No longer checked: 1")).toBeTruthy();
  press(/^Offered water/); fireEvent.change(screen.getByLabelText("How it is checked"), { target: { value: "none" } }); expect(screen.queryByRole("button", { name: "Use this checklist" })).toBeNull();
  press("Down: Welcomed warmly"); press("Remove: Agreed first"); press("Save"); expect((await screen.findByRole("alert")).textContent).toContain("1 to 8 steps"); expect(saveChecklist).not.toHaveBeenCalled();
  press("Remove: Price"); press("Save"); await waitFor(() => expect(saveChecklist).toHaveBeenCalled()); const areas = vi.mocked(saveChecklist).mock.calls[0]![2]; expect(areas.map((area) => area.steps.map((item) => [item.key, item.how]))).toEqual([[["water", "none"], ["warm", "recording"]]]);
});
it("uses it after a yes, and leaves that to a second person where needed", async () => {
  await open(page({ draft: draft() })); press("Use this checklist"); await waitFor(() => expect(applyChecklist).toHaveBeenCalledWith("d1", 1)); cleanup();
  await open(page({ can_use: false, draft: draft() })); expect(screen.getByRole<HTMLButtonElement>("button", { name: "Use this checklist" }).disabled).toBe(true); expect(screen.getByText(/Another person must approve/)).toBeTruthy(); press("Throw away"); await waitFor(() => expect(dropChecklist).toHaveBeenCalledWith("d1"));
});
it("tries it on chats and shows each step, never a guess", async () => {
  vi.mocked(fetchChatPage).mockResolvedValue({ rows: [{ id: "c1", employee_name: "Asha", created_at: "2027-01-01T10:00:00Z", transcript_ready: true, retention_expired: false, analysis: { title: "Ring" } }, { id: "c2", employee_name: "Asha", created_at: "2027-01-01T10:00:00Z", transcript_ready: false, retention_expired: false, analysis: null }] } as never);
  const check = { area: "area_1", key: "warm", label: "Welcomed warmly", rating: 2, gap: "No welcome was heard", coach: null, evidence: [] };
  await open(page({ draft: draft({ trials: [{ session_id: "c9", state: "done", current: true, title: "Bridal set", employee_name: "Asha", recorded_at: "2027-01-01T10:00:00Z", result: { status: "scored", checks: [check] } }, { session_id: "c8", state: "done", current: false, title: "Older", employee_name: "Asha", recorded_at: "", result: null }] }) }));
  const tried = screen.getByText("0 of 1 done").closest("details")!; expect(within(tried).getByText("Missed")).toBeTruthy(); expect(within(tried).getByText("No welcome was heard")).toBeTruthy(); expect(within(tried).getByText("Not counted")).toBeTruthy(); expect(within(tried).queryByText("Offered water")).toBeNull(); expect(screen.queryByText("Try: Older")).toBeNull();
  press("Try it"); const drawer = await screen.findByRole("dialog"); await within(drawer).findByText("Ring"); expect(within(drawer).getAllByRole("checkbox")).toHaveLength(1); fireEvent.click(within(drawer).getByRole("checkbox")); fireEvent.click(within(drawer).getByRole("button", { name: "Try on 1" })); await waitFor(() => expect(tryChecklist).toHaveBeenCalledWith("d1", 1, ["c1"]));
});
it("says when a document was changed in Ask Kiara, and opens the one in use for changes", async () => {
  await open(page({ active: { ...page().active, sources: [{ title: "Greeting SOP", newer: true, gone: false }] } })); expect(screen.getByText(/Changed in Ask Kiara since: Greeting SOP/)).toBeTruthy(); press("Change"); await waitFor(() => expect(copyChecklist).toHaveBeenCalled());
});
