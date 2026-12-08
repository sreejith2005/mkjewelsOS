// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock("@jewelos/data/tasks/delegation", () => ({ loadQuickDelegationAccess: mocks.load, saveQuickDelegationAccess: mocks.save }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { QuickDelegationAccess } from "./QuickDelegationAccess";

const person = (id: string, name: string, enabled: boolean) => ({ id, name, code: null, role: "staff", branchName: "Bandra", departmentName: "Sales", designation: null, enabled });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Who can use Quick delegation", () => {
  it("lists who has it, lets a person be turned on, and reloads your own access when it is you", async () => {
    mocks.load.mockResolvedValue([person("me", "Ram Malani", false), person("p2", "Neha Jaiswal", true)]);
    mocks.save.mockResolvedValue(undefined);
    const selfChanged = vi.fn();
    render(<QuickDelegationAccess onSelfChanged={selfChanged} selfId="me" />);
    expect(await screen.findByText(/1 person has it: Neha Jaiswal/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Choose people/ }));
    const list = screen.getByRole("list", { name: "People and their Quick delegation access" });
    const mine = within(list).getByRole("switch", { name: "Quick delegation for Ram Malani" });
    expect(mine.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(mine);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith("me", true));
    await waitFor(() => expect(within(list).getByRole("switch", { name: "Quick delegation for Ram Malani" }).getAttribute("aria-checked")).toBe("true"));
    expect(selfChanged).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByPlaceholderText("Search name, code, department"), { target: { value: "neha" } });
    expect(within(list).queryByText(/Ram Malani/)).toBeNull();
    fireEvent.click(within(list).getByRole("switch", { name: "Quick delegation for Neha Jaiswal" }));
    await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith("p2", false));
    expect(selfChanged).toHaveBeenCalledTimes(1);
  });
});
