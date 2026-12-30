// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadTeamToday: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}), saveProfilePhoto: vi.fn() }));

import { HomeTeamCheckIn } from "./HomeTeamCheckIn";

const person = (name: string, extra: object = {}) => ({ id: name, name, branch: "Bandra", department: "Sales", mine: false, expected: true, status: "not_yet", in: null, late: false, ...extra });
const team = (...people: object[]) => ({ day: "2026-12-30", people });
const view = (refreshSignal = 0, onNavigate = vi.fn()) => <HomeTeamCheckIn onNavigate={onNavigate} refreshSignal={refreshSignal} />;
const waiting = () => within(screen.getByRole("list", { name: "Not checked in yet" })).getAllByRole("listitem").map((row) => row.textContent);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("lists who has not checked in, the coordinator's own departments first and everyone on request", async () => {
  api.loadTeamToday.mockResolvedValue(team(person("Asha", { mine: true }), person("Bina", { mine: true, in: "2026-12-30T04:40:00Z", status: "working" }), person("Chetan", { department: "Accounts", status: "absent" }),
    person("Dev", { mine: true, status: "week_off" }), person("Esha", { expected: false }), person("Farah", { mine: true, expected: false, status: "no_record" })));
  const onNavigate = vi.fn();
  render(view(0, onNavigate));
  await screen.findByText("Asha");
  expect(waiting()).toHaveLength(1);
  expect(screen.getByText("Sales · Bandra")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Everyone" }));
  expect(waiting()).toHaveLength(2);
  expect(screen.getByText("Absent")).toBeTruthy();
  for (const name of ["Bina", "Dev", "Esha", "Farah"]) expect(screen.queryByText(name)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Team attendance" }));
  expect(onNavigate).toHaveBeenCalledWith("/attendance?tab=team");
});

it("takes a person off after their check-in, and says so when everyone is in", async () => {
  api.loadTeamToday.mockResolvedValueOnce(team(person("Asha", { mine: true }))).mockResolvedValueOnce(team(person("Asha", { mine: true, in: "2026-12-30T04:40:00Z", status: "working" })));
  const { rerender } = render(view());
  await screen.findByText("Asha");
  rerender(view(1));
  expect(await screen.findByText("Everyone who has to check in is in.")).toBeTruthy();
  expect(screen.queryByText("Asha")).toBeNull();
});

it("shows a few people and the rest on request, without a choice when no department is theirs", async () => {
  api.loadTeamToday.mockResolvedValue(team(...Array.from({ length: 9 }, (_, index) => person(`Person ${index}`))));
  render(view());
  await screen.findByText("Person 0");
  expect(screen.queryByRole("button", { name: "Everyone" })).toBeNull();
  expect(waiting()).toHaveLength(6);
  fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
  expect(waiting()).toHaveLength(9);
});

it("shows nothing to someone who may not see the team, or when the read fails", async () => {
  api.loadTeamToday.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("offline"));
  const { container, rerender } = render(view());
  await waitFor(() => expect(api.loadTeamToday).toHaveBeenCalledTimes(1));
  expect(container.textContent).toBe("");
  rerender(view(1));
  await waitFor(() => expect(api.loadTeamToday).toHaveBeenCalledTimes(2));
  expect(container.textContent).toBe("");
});
