// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SiAccess } from "@jewelos/core";
import { fetchSiAccess, saveSiAccess } from "@jewelos/data/recordingLive";
import { StoreIntelligenceAccess } from "./StoreIntelligenceAccess";

vi.mock("@jewelos/data", () => ({ WorkspaceError: class extends Error {} }));
vi.mock("@jewelos/data/recordingLive", () => ({ fetchSiAccess: vi.fn(), saveSiAccess: vi.fn(async () => undefined) }));
const access = (patch: Partial<SiAccess> = {}): SiAccess => ({ choice: "own", by_role: true, fixed: false, self: false, records: true, home_branch_id: "b1", branch_ids: [], stores: [{ id: "b1", name: "Main" }, { id: "b2", name: "Second" }], ...patch });
const open = async (patch: Partial<SiAccess> = {}) => { vi.mocked(fetchSiAccess).mockResolvedValue(access(patch)); const onSaved = vi.fn(); render(<StoreIntelligenceAccess onSaved={onSaved} profileId="p1" />); await screen.findByText("Store Intelligence"); return onSaved; };
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("gives one person the alerts and chats of chosen stores", async () => {
  const onSaved = await open(); expect(button("Save").disabled).toBe(true); expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: /Alerts and chats of stores/ })); expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Main" }).checked).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Second" })); fireEvent.click(button("Save")); await waitFor(() => expect(onSaved).toHaveBeenCalled()); expect(saveSiAccess).toHaveBeenCalledWith("p1", "stores", ["b1", "b2"]);
});
it("needs a store, says why a choice was refused, and gives the decision back to the role", async () => {
  await open({ choice: "stores", by_role: false, branch_ids: ["b1"] }); fireEvent.click(screen.getByRole("checkbox", { name: "Main" })); expect(button("Save").disabled).toBe(true); fireEvent.click(screen.getByRole("checkbox", { name: "Second" }));
  vi.mocked(saveSiAccess).mockRejectedValueOnce(new Error("Their own store must be ticked.")); fireEvent.click(button("Save")); expect((await screen.findByRole("alert")).textContent).toContain("own store");
  fireEvent.click(button("Let the role decide")); await waitFor(() => expect(saveSiAccess).toHaveBeenLastCalledWith("p1", null, []));
});
it("leaves a Super Admin and oneself as they are", async () => {
  await open({ choice: "all", fixed: true }); expect(screen.getByRole<HTMLFieldSetElement>("group", { name: "Store Intelligence" }).disabled).toBe(true); expect(screen.queryByRole("button")).toBeNull();
});
