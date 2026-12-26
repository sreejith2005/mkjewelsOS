// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { FmsFlowDefinition } from "@jewelos/core";
import type { FmsData } from "./api";
import { FmsNewWorkflowDialog, FmsSheetImport, matchSheetPerson } from "./FmsNewWorkflow";

const api = vi.hoisted(() => ({ saveFmsDraft: vi.fn(), saveQuestionnaireDraft: vi.fn(), publishQuestionnaireDraft: vi.fn() }));
vi.mock("./api", () => ({ saveFmsDraft: api.saveFmsDraft }));
vi.mock("./questionnaire", () => ({ saveQuestionnaireDraft: api.saveQuestionnaireDraft, publishQuestionnaireDraft: api.publishQuestionnaireDraft }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const user = (id: string, employee_name: string) => ({ id, employee_name, working_status: "active", is_login_enabled: true });
const data = { users: [user("00000000-0000-4000-8000-000000000001", "BADRI SAMPLE"), user("00000000-0000-4000-8000-000000000002", "UMA TEST"), user("00000000-0000-4000-8000-000000000003", "RAVI ONE"), user("00000000-0000-4000-8000-000000000004", "RAVI TWO")] } as unknown as FmsData;
const csv = ["What,,1. CUT,,,,2. POLISH,,,", "Who,,Shop,,,,Shop,,,", "When,,1,,,,2,,,", "ORDER NO,CATEGORY,TAT,DOER,PLANNED,ACTUAL,TAT,DOER,PLANNED,ACTUAL",
  "A1,RING,1,BADRI SAMPLE,26/12/2026,26/12/2026,2,STRANGER,27/12/2026,", "A2,RING,1,BADRI SAMPLE,26/12/2026,26/12/2026,2,STRANGER,27/12/2026,"].join("\n");
const choose = (text: string) => {
  const file = new File([text], "Workshop FMS - Sheet1.csv", { type: "text/csv" });
  // jsdom's File lacks arrayBuffer(); every browser has it.
  Object.defineProperty(file, "arrayBuffer", { value: () => Promise.resolve(new TextEncoder().encode(text).buffer) });
  return userEvent.setup().upload(screen.getByLabelText(/FMS sheet/), file);
};

it("offers the three ways, and the sheet only to those who can set up uploads", async () => {
  const onChoose = vi.fn();
  const view = render(<FmsNewWorkflowDialog ai="on" onChoose={onChoose} onClose={() => undefined} sheet />);
  await userEvent.setup().click(screen.getByRole("button", { name: /From Google Sheet/ }));
  expect(onChoose).toHaveBeenCalledWith("sheet");
  view.rerender(<FmsNewWorkflowDialog ai="off" onChoose={onChoose} onClose={() => undefined} sheet={false} />);
  expect(screen.queryByRole("button", { name: /From Google Sheet/ })).toBeNull();
  expect((screen.getByRole("button", { name: /Build with AI/ }) as HTMLButtonElement).disabled).toBe(true);
});

it("matches a sheet's name to one employee, never to one of two", () => {
  expect(matchSheetPerson("Uma Middle Test", data.users)).toBe("00000000-0000-4000-8000-000000000002");
  expect(matchSheetPerson("BADRI", data.users)).toBe("00000000-0000-4000-8000-000000000001");
  expect(matchSheetPerson("RAVI", data.users)).toBe("");
});

it("shows the steps it found and saves them as a draft with the people chosen", async () => {
  api.saveFmsDraft.mockResolvedValue("flow-1"); const onCreated = vi.fn(() => Promise.resolve());
  render(<FmsSheetImport data={data} onClose={() => undefined} onCreated={onCreated} />);
  await choose(csv);
  expect(await screen.findByText("1. Cut")).toBeTruthy(); expect(screen.getByText("2. Polish")).toBeTruthy();
  expect((screen.getByLabelText("Workflow name") as HTMLInputElement).value).toBe("Workshop FMS");
  expect((screen.getByLabelText("BADRI SAMPLE") as HTMLSelectElement).value).toBe("00000000-0000-4000-8000-000000000001");
  await userEvent.setup().selectOptions(screen.getByLabelText("STRANGER"), "RAVI TWO");
  await userEvent.setup().click(screen.getByRole("button", { name: "Create draft" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith("flow-1"));
  const [id, saved] = api.saveFmsDraft.mock.calls[0] as [string | null, FmsFlowDefinition];
  expect(id).toBeNull();
  expect(saved.stages.map((stage) => [stage.name, stage.assigneeRules[0]?.userProfileId])).toEqual([["Cut", "00000000-0000-4000-8000-000000000001"], ["Polish", "00000000-0000-4000-8000-000000000004"], ["Closed", undefined]]);
  expect(saved.startMode).toBe("data_upload"); expect(JSON.stringify(saved)).not.toContain("A1");
  expect(api.saveQuestionnaireDraft).not.toHaveBeenCalled();
});

it("says why a file is not an FMS sheet", async () => {
  render(<FmsSheetImport data={data} onClose={() => undefined} onCreated={() => Promise.resolve()} />);
  await choose("Name,Amount\nA,1");
  expect(await screen.findByText(/no PLANNED and ACTUAL columns/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Create draft" })).toBeNull();
});
