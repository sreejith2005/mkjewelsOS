// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { loadPersonFormAccess, savePersonFormAccess } = vi.hoisted(() => ({ loadPersonFormAccess: vi.fn(), savePersonFormAccess: vi.fn() }));
vi.mock("@jewelos/data/forms/audience", () => ({ loadPersonFormAccess, savePersonFormAccess }));
vi.mock("@/features/profile/PersonAvatar", () => ({ PersonAvatar: () => null }));
import { FormAccessManager } from "./FormAccessManager";

const people = [["asha", "Zzq Asha"], ["owner", "Zzq Owner"]].map(([id, employee_name]) => ({ id: id!, employee_name: employee_name!, employee_code: null, branch_id: null, department_id: null, user_role: "staff" }));
const forms = [
  { id: "f1", name: "Order form", fms: false, visible: true, usual: true, own: null },
  { id: "f2", name: "Follow-up step", fms: true, visible: true, usual: false, own: true },
];
const open = () => render(<FormAccessManager branchNames={new Map()} departmentNames={new Map()} onClose={vi.fn()} people={people} />);
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
beforeEach(() => { loadPersonFormAccess.mockReset(); savePersonFormAccess.mockReset(); loadPersonFormAccess.mockResolvedValue({ manages: false, forms }); savePersonFormAccess.mockResolvedValue(undefined); });
afterEach(cleanup);

it("saves only the forms that were changed for the chosen person", async () => {
  const user = userEvent.setup();
  open();
  expect(loadPersonFormAccess).not.toHaveBeenCalled();
  await user.click(screen.getByRole("radio", { name: "Zzq Asha" }));
  await waitFor(() => expect(box("Order form").checked).toBe(true));
  expect(screen.getByRole("group", { name: "FMS workflow forms" })).toBeTruthy();
  await user.click(box("Order form"));
  await user.click(screen.getByRole("button", { name: "Use the form's setting for Follow-up step" }));
  expect(box("Follow-up step").checked).toBe(false);
  expect(screen.getByText("2 changes to save")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(savePersonFormAccess).toHaveBeenCalledWith("asha", [{ id: "f1", visible: false }, { id: "f2", visible: null }]));
  expect(await screen.findByText("Saved")).toBeTruthy();
});

it("a change taken back is not saved", async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("radio", { name: "Zzq Asha" }));
  await waitFor(() => box("Order form"));
  await user.click(box("Order form")); await user.click(box("Order form"));
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
});

it("somebody who manages forms sees them all, so there is nothing to tick", async () => {
  loadPersonFormAccess.mockResolvedValue({ manages: true, forms });
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("radio", { name: "Zzq Owner" }));
  expect(await screen.findByText("Zzq Owner can manage forms, so they see every form.")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
