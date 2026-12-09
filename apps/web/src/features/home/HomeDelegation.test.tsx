// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomePinnedEmployee } from "@jewelos/data/tasks/homePins";
import type { EmployeeProgress } from "@/features/analytics/types";
import type { UserProfile } from "@/types";

const mocks = vi.hoisted(() => ({
  loadPins: vi.fn(),
  progress: vi.fn(),
  interpret: vi.fn(),
  composer: vi.fn(),
  savePins: vi.fn(),
}));
vi.mock("@jewelos/data/tasks/homePins", () => ({ loadHomePinnedEmployees: mocks.loadPins, saveHomePinnedEmployees: mocks.savePins }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/analytics/api", () => ({ fetchEmployeeTaskProgress: mocks.progress, fetchReportingOptions: vi.fn() }));
vi.mock("@/features/tasks/voiceApi", () => ({ interpretTaskVoiceNote: mocks.interpret }));
vi.mock("@/features/tasks/GlobalVoiceTaskComposer", () => ({
  GlobalVoiceTaskComposer: (props: { presetAssigneeId?: string; initialVoice?: { transcript: string }; onReady: () => void }) => {
    mocks.composer(props);
    props.onReady();
    return <div data-testid="composer">Preview for {props.presetAssigneeId} · {props.initialVoice?.transcript ?? "typed"}</div>;
  },
}));

const { HomeDelegationSection } = await import("./HomeDelegation");

const neha: HomePinnedEmployee = { id: "neha", name: "Neha Shah", branchId: "b1", branchName: "Main", departmentId: "d1", departmentName: "Sales", designation: "Executive", countsVisible: true };
const sumil: HomePinnedEmployee = { id: "sumil", name: "Sumil Rao", branchId: "b2", branchName: "Other", departmentId: "d2", departmentName: "Operations", designation: null, countsVisible: false };
const progress: EmployeeProgress = {
  employees: [{ user_profile_id: "neha", employee_name: "Neha Shah", branch_id: "b1", branch_name: "Main", department_id: "d1", department_name: "Sales", assigned: 8, completed: 5, remaining: 3, overdue: 1, on_time_completed: 4 }],
  departments: [],
  branches: [],
};
const profile = { id: "lead", tenant_id: "t1", employee_name: "Director" } as UserProfile;

class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true;
  state: "inactive" | "recording" | "paused" = "inactive";
  mimeType = "audio/webm;codecs=opus";
  constructor(readonly stream: MediaStream) { super(); }
  start() { this.state = "recording"; }
  pause() { this.state = "paused"; }
  resume() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["voice"], { type: this.mimeType }) }));
    this.dispatchEvent(new Event("stop"));
  }
}
const getUserMedia = vi.fn(() => Promise.resolve({ getTracks: () => [{ stop: () => undefined }] } as unknown as MediaStream));

beforeEach(() => {
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  mocks.loadPins.mockResolvedValue([neha, sumil]);
  mocks.progress.mockResolvedValue(progress);
  mocks.interpret.mockResolvedValue({ transcript: "Neha, aaj hi report bhejna", draft: {}, gaps: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderSection(onNavigate = vi.fn()) {
  render(<HomeDelegationSection onNavigate={onNavigate} profile={profile} refreshSignal={0} />);
  return onNavigate;
}

describe("HomeDelegationSection", () => {
  it("shows pinned people with counts from Task Control, and none outside its scope", async () => {
    renderSection();
    const nehaCounts = await screen.findByLabelText("Neha Shah task counts");
    await waitFor(() => expect(within(nehaCounts).getByText("8")).toBeTruthy());
    expect(within(nehaCounts).getByText("63%")).toBeTruthy();
    expect(within(screen.getByLabelText("Sumil Rao task counts")).getAllByText("—")).toHaveLength(4);
    expect(mocks.progress).toHaveBeenCalledWith(expect.objectContaining({ from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });

  it("asks for a new period when the range changes", async () => {
    renderSection();
    await screen.findByLabelText("Neha Shah task counts");
    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    await waitFor(() => expect(mocks.progress).toHaveBeenLastCalledWith(expect.objectContaining({ from: expect.stringMatching(/-01$/) })));
  });

  it("opens a person's tasks from their name, separately from the mic", async () => {
    const onNavigate = renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Open Neha Shah's tasks" }));
    expect(onNavigate).toHaveBeenCalledWith("/task-templates?tab=tasks&user=neha");
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("records for the tapped person and opens the preview already assigned to them", async () => {
    renderSection();
    const mic = await screen.findByRole("button", { name: "Record a task for Neha Shah" });
    await act(async () => { fireEvent.click(mic); });
    const recorder = await screen.findByTestId("delegation-recorder");
    expect(within(recorder).getByText(/Recording for Neha Shah/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Record a task for Sumil Rao" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(recorder).getByRole("button", { name: "Pause" }));
    expect(within(recorder).getByText(/Paused for Neha Shah/)).toBeTruthy();
    fireEvent.click(within(recorder).getByRole("button", { name: "Resume" }));

    // The recorder refuses a clip under one second as a mis-tap.
    const later = Date.now() + 5_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await act(async () => { fireEvent.click(within(screen.getByTestId("delegation-recorder")).getByRole("button", { name: "Done" })); });

    expect(await screen.findByTestId("composer")).toHaveProperty("textContent", "Preview for neha · Neha, aaj hi report bhejna");
    expect(mocks.interpret).toHaveBeenCalledTimes(1);
  });

  it("discards a cancelled recording without uploading it", async () => {
    renderSection();
    const mic = await screen.findByRole("button", { name: "Record a task for Neha Shah" });
    await act(async () => { fireEvent.click(mic); });
    const cancel = within(await screen.findByTestId("delegation-recorder")).getByRole("button", { name: "Cancel" });
    await act(async () => { fireEvent.click(cancel); });
    expect(screen.queryByTestId("delegation-recorder")).toBeNull();
    expect(mocks.interpret).not.toHaveBeenCalled();
    expect(screen.queryByTestId("composer")).toBeNull();
  });

  it("offers Type instead when the microphone is blocked", async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException("blocked", "NotAllowedError"));
    renderSection();
    const mic = await screen.findByRole("button", { name: "Record a task for Neha Shah" });
    await act(async () => { fireEvent.click(mic); });
    expect(await screen.findByText(/Microphone access was blocked/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(await screen.findByTestId("composer")).toHaveProperty("textContent", "Preview for neha · typed");
  });

  it("invites the leader to pin people when the list is empty", async () => {
    mocks.loadPins.mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText("Pin the people you delegate to most")).toBeTruthy();
    expect(mocks.progress).not.toHaveBeenCalled();
  });

  it("keeps voice available when counts cannot be loaded", async () => {
    mocks.progress.mockRejectedValue(new Error("Employee progress is not authorized"));
    renderSection();
    expect(await screen.findByText(/Task counts are unavailable right now/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Record a task for Neha Shah" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("lets the leader retry when the list cannot be loaded", async () => {
    mocks.loadPins.mockRejectedValueOnce(new Error("offline"));
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Neha Shah task counts")).toBeTruthy();
  });

  it("opens the existing task form for that person from Assign task", async () => {
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Assign a task to Sumil Rao" }));
    expect((await screen.findByTestId("composer")).textContent).toBe("Preview for sumil · typed");
  });

  it("moves a person earlier and removes a person from the card menu, saving the list", async () => {
    mocks.savePins.mockResolvedValue(undefined);
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "More for Sumil Rao" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Move earlier/ }));
    await waitFor(() => expect(mocks.savePins).toHaveBeenLastCalledWith(["sumil", "neha"]));
    const cards = within(screen.getByRole("list", { name: "Pinned people" })).getAllByRole("listitem");
    expect(cards[0]!.textContent).toContain("Sumil Rao");
    fireEvent.click(screen.getByRole("button", { name: "More for Neha Shah" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove from list/ }));
    await waitFor(() => expect(mocks.savePins).toHaveBeenLastCalledWith(["sumil"]));
    expect(screen.queryByText("Neha Shah")).toBeNull();
  });

  it("puts the list back if saving fails", async () => {
    mocks.savePins.mockRejectedValue(new Error("nope"));
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "More for Neha Shah" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove from list/ }));
    await waitFor(() => expect(mocks.savePins).toHaveBeenCalled());
    expect(await screen.findByText("Neha Shah")).toBeTruthy();
  });
});
