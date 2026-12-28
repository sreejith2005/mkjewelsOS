// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { loadFormAudience, saveFormAudience } = vi.hoisted(() => ({ loadFormAudience: vi.fn(), saveFormAudience: vi.fn() }));
vi.mock("@jewelos/data/forms/audience", () => ({ loadFormAudience, saveFormAudience }));
import { FormAudienceControl } from "./FormAudienceControl";

const departments = [{ id: "crm", name: "CRM", people: [{ id: "asha", name: "Zzq Asha" }, { id: "bina", name: "Zzq Bina" }] }, { id: "sales", name: "Sales", people: [{ id: "chirag", name: "Zzq Chirag" }] }];
beforeEach(() => { loadFormAudience.mockReset(); saveFormAudience.mockReset(); loadFormAudience.mockResolvedValue({ audience: { everyone: true, departments: {}, people: {} }, departments }); });
afterEach(cleanup);

it("gives a form to one department without one of its people", async () => {
  saveFormAudience.mockImplementation(async (_: string, audience: unknown) => audience);
  const onSaved = vi.fn(async () => {});
  const user = userEvent.setup();
  render(<FormAudienceControl familyId="fam" name="Zzq Form" onSaved={onSaved} />);
  expect(await screen.findByText("Everyone")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Choose who sees it" }));
  const dialog = within(screen.getByRole("dialog"));
  expect((dialog.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(dialog.getByRole("button", { name: "Only the ones I tick" }));
  expect(dialog.getByRole("status").textContent).toBe("Nobody yet");
  await user.click(dialog.getByRole("checkbox", { name: "CRM" }));
  await user.click(dialog.getByRole("button", { name: "People in CRM" }));
  expect((dialog.getByRole("checkbox", { name: "Zzq Asha" }) as HTMLInputElement).checked).toBe(true);
  await user.click(dialog.getByRole("checkbox", { name: "Zzq Bina" }));
  expect(dialog.getByRole("button", { name: "People in CRM" }).textContent).toBe("1 of 2");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(saveFormAudience).toHaveBeenCalledWith("fam", { everyone: false, departments: { crm: true }, people: { bina: false } });
  expect(screen.getByText("Only CRM, without 1 person")).toBeTruthy();
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("keeps the choices on screen when they cannot be saved", async () => {
  saveFormAudience.mockRejectedValue(new Error("Only people who manage forms can choose who sees them"));
  const user = userEvent.setup();
  render(<FormAudienceControl familyId="fam" name="Zzq Form" onSaved={vi.fn(async () => {})} />);
  await user.click(await screen.findByRole("button", { name: "Choose who sees it" }));
  await user.click(screen.getByRole("checkbox", { name: "Sales" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Only people who manage forms can choose who sees them")).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: "Sales" }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
});

it("says when the setting could not be read and reads it again", async () => {
  loadFormAudience.mockRejectedValueOnce(new Error("offline"));
  const user = userEvent.setup();
  render(<FormAudienceControl familyId="fam" name="Zzq Form" onSaved={vi.fn(async () => {})} />);
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Everyone")).toBeTruthy();
});
