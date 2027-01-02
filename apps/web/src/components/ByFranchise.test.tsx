// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadFranchiseSetup: vi.fn(), saveFranchiseSection: vi.fn(), copyFranchiseSection: vi.fn() }));
vi.mock("@jewelos/data/users/franchiseSetup", () => api);
import { ByFranchise } from "./ByFranchise";

const franchises = [{ id: "mum", name: "Mumbai" }, { id: "ahd", name: "Ahmedabad" }];
const setup = { can_switch: true, separate: [] as string[], franchises };
const show = () => render(<ByFranchise section="attendance.rules">{(franchise) => <p>Rules of {franchise?.name ?? "everyone"}</p>}</ByFranchise>);
beforeEach(() => { api.loadFranchiseSetup.mockResolvedValue(setup); api.saveFranchiseSection.mockResolvedValue(undefined); api.copyFranchiseSection.mockResolvedValue(undefined); vi.spyOn(window, "confirm").mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("starts the same for everyone and is switched to each franchise's own", async () => {
  show();
  await screen.findByText("Rules of everyone");
  api.loadFranchiseSetup.mockResolvedValue({ ...setup, separate: ["attendance.rules"] });
  fireEvent.click(screen.getByRole("button", { name: "Different by franchise" }));
  await screen.findByText("Rules of Mumbai");
  expect(api.saveFranchiseSection).toHaveBeenCalledWith("attendance.rules", true);
  fireEvent.click(screen.getByRole("button", { name: "Ahmedabad" }));
  expect(screen.getByText("Rules of Ahmedabad")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copy from Mumbai" }));
  await waitFor(() => expect(api.copyFranchiseSection).toHaveBeenCalledWith("attendance.rules", "mum", "ahd"));
});

it("keeps the setup when going back is not confirmed", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  api.loadFranchiseSetup.mockResolvedValue({ ...setup, separate: ["attendance.rules"] });
  show();
  await screen.findByText("Rules of Mumbai");
  fireEvent.click(screen.getByRole("button", { name: "Same for all" }));
  expect(api.saveFranchiseSection).not.toHaveBeenCalled();
});

it("shows HR of one franchise only their own, without the switch", async () => {
  api.loadFranchiseSetup.mockResolvedValue({ can_switch: false, separate: ["attendance.rules"], franchises: [franchises[1]] });
  show();
  await screen.findByText("Rules of Ahmedabad");
  expect(screen.queryByRole("button", { name: "Same for all" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mumbai" })).toBeNull();
});

it("shows nothing to change to someone with no franchise of their own", async () => {
  api.loadFranchiseSetup.mockResolvedValue({ can_switch: false, separate: ["attendance.rules"], franchises: [] });
  show();
  await screen.findByText(/Each franchise has its own setup here/);
  expect(screen.queryByText(/Rules of/)).toBeNull();
});

it("never shows the common setup when it cannot be read whether it differs", async () => {
  api.loadFranchiseSetup.mockRejectedValue(new Error("No connection"));
  show();
  await screen.findByText(/No connection/);
  expect(screen.queryByText(/Rules of/)).toBeNull();
});
