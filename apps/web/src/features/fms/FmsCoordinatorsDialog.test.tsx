// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchFlowCoordinators: vi.fn(), saveFlowCoordinators: vi.fn() }));
vi.mock("@jewelos/data/users/processCoordinators", () => api);
import { FmsCoordinatorsDialog } from "./FmsCoordinatorsDialog";

const person = (id: string, name: string, responsibility: string | null) => ({ id, name, branch_name: "Main", available_now: true, responsibility, backup_rank: null });
const show = (canManage: boolean, onClose = vi.fn()) => {
  api.fetchFlowCoordinators.mockResolvedValue({ canManage, coordinators: [person("c1", "Priya", "primary"), person("c2", "Ravi", null)] });
  render(<FmsCoordinatorsDialog familyId="f1" onClose={onClose} workflowName="Order to delivery" />);
  return onClose;
};
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("saves the ticked coordinators of the workflow, then closes", async () => {
  api.saveFlowCoordinators.mockResolvedValue(undefined);
  const onClose = show(true);
  fireEvent.click(await screen.findByRole("checkbox", { name: /Ravi/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Priya/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(api.saveFlowCoordinators).toHaveBeenCalledWith("f1", [{ id: "c2", responsibility: "primary", backup_rank: null }]);
});

it("keeps the ticks and shows the reason when saving fails", async () => {
  api.saveFlowCoordinators.mockRejectedValue(new Error("This Process Coordinator is not active"));
  const onClose = show(true);
  fireEvent.click(await screen.findByRole("checkbox", { name: /Ravi/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("This Process Coordinator is not active")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  expect((screen.getByRole("checkbox", { name: /Ravi/ }) as HTMLInputElement).checked).toBe(true);
});

it("only shows them to someone who may not change them", async () => {
  show(false);
  expect(((await screen.findByRole("checkbox", { name: /Priya/ })) as HTMLInputElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});
