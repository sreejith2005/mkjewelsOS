// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PerformanceEmployee } from "@jewelos/core";
import { EmployeeTable } from "./EmployeeTable";
import { TeamDelaySummary } from "./TeamDelaySummary";

const person = (id: string, name: string, counts: Partial<PerformanceEmployee>): PerformanceEmployee => ({
  user_profile_id: id, employee_name: name, branch_id: "b", branch_name: "Main", department_id: "d", department_name: "Sales", active: true,
  assigned: 0, on_time: 0, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0, ...counts,
});
const employees = [
  person("1", "Asha Rao", { assigned: 5, on_time: 2, late: 1, overdue: 2 }),
  person("2", "Ravi Kumar", { assigned: 3, on_time: 3 }),
  person("3", "Idle Person", {}),
];
const penalty = { pointsPerLateTask: 2, pointsPerOverdueTask: 3 };

afterEach(cleanup);

describe("Director view of delays", () => {
  it("counts people on track and with delays and totals penalty points above the one people table", () => {
    render(<TeamDelaySummary employees={employees} penalty={penalty}><EmployeeTable employees={employees} onOpenCell={vi.fn()} onOpenEmployee={vi.fn()} penalty={penalty} /></TeamDelaySummary>);
    expect(screen.getByText("People on track", { selector: "dt" }).nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("People with delays", { selector: "dt" }).nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("Penalty points", { selector: "dt" }).nextElementSibling?.textContent).toBe("8");
    const section = screen.getByRole("region", { name: "Who is on time, who is delayed" });
    expect(within(section).getAllByRole("table")).toHaveLength(1);
  });

  it("marks delayed rows, shows penalty points and can list only people with delays", () => {
    render(<EmployeeTable employees={employees} onOpenCell={vi.fn()} onOpenEmployee={vi.fn()} penalty={penalty} />);
    const asha = screen.getByRole("button", { name: "Asha Rao" }).closest("tr")!;
    expect(asha.getAttribute("data-delayed")).toBe("true");
    expect(asha.lastElementChild?.textContent).toBe("8");
    expect(screen.getByRole("button", { name: "Ravi Kumar" }).closest("tr")!.getAttribute("data-delayed")).toBeNull();
    fireEvent.click(screen.getByLabelText("Only people with delays"));
    expect(screen.queryByRole("button", { name: "Ravi Kumar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Asha Rao" })).toBeTruthy();
  });
});
