// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadAttendancePeople: vi.fn(), saveHoliday: vi.fn(), removeAttendanceHoliday: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
import type { AttendanceSetup, Holiday } from "@jewelos/data/attendance/api";
import { Holidays } from "./Holidays";

const open = (holidays: readonly Holiday[] = []) => {
  api.saveHoliday.mockResolvedValue("h9");
  api.loadAttendancePeople.mockResolvedValue([["a", "Asha Demo", "d1"], ["b", "Bina Demo", "d1"], ["c", "Chetan Demo", "d2"]].map(([id, name, department_id]) => ({ id, name, department_id })));
  // Only what this screen reads.
  const setup = { holidays, branches: [{ id: "s1", name: "BANDRA" }], departments: [{ id: "d1", name: "SALES", branch: null }, { id: "d2", name: "MIS", branch: null }] } as unknown as AttendanceSetup;
  render(<Holidays onChanged={() => undefined} setup={setup} />);
};
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const save = async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); await waitFor(() => expect(api.saveHoliday).toHaveBeenCalled()); return api.saveHoliday.mock.calls[0]?.[0] as Record<string, unknown>; };
const add = (who: string) => { fireEvent.click(screen.getByRole("button", { name: "Add holiday" })); fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2027-10-10" } }); fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Jain New Year" } }); fireEvent.change(screen.getByLabelText("For"), { target: { value: who } }); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("adds a holiday for everyone or one store", async () => {
  open(); add("s1");
  expect(await save()).toEqual({ id: null, day: "2027-10-10", name: "Jain New Year", branch_id: "s1", some: false, department_ids: [], person_ids: [], except_ids: [] });
});

it("ticks everyone of a department, and leaves out who is unticked", async () => {
  open(); add("some");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Everyone in SALES" }));
  expect([box("Asha Demo").checked, box("Bina Demo").checked]).toEqual([true, true]);
  fireEvent.click(box("Bina Demo"));
  expect(box("Bina Demo").checked).toBe(false);
  expect(box("Everyone in SALES").indeterminate).toBe(true);
  expect(await save()).toMatchObject({ some: true, branch_id: null, department_ids: ["d1"], except_ids: ["b"], person_ids: [] });
});

it("chooses single people, and refuses nobody", async () => {
  open(); add("some");
  await screen.findByRole("checkbox", { name: "Everyone in MIS" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Choose at least one department or person.")).toBeTruthy();
  expect(api.saveHoliday).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "People in MIS" }));
  fireEvent.click(box("Chetan Demo"));
  expect(await save()).toMatchObject({ department_ids: [], person_ids: ["c"], except_ids: [] });
});

it("lets go of a department when its last person is unticked", async () => {
  open([{ id: "h1", day: "2027-10-10", name: "Own day", branch_id: null, branch: null, department_ids: ["d1"], person_ids: ["c"], except_ids: ["a"] }]);
  expect(screen.getByText("SALES, 1 person (without 1)")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change Own day" }));
  await screen.findByRole("checkbox", { name: "Bina Demo" });
  expect(box("Asha Demo").checked).toBe(false);
  fireEvent.click(box("Bina Demo"));
  expect(await save()).toMatchObject({ id: "h1", department_ids: [], person_ids: ["c"], except_ids: [] });
});
