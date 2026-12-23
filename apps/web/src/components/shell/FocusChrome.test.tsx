// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Home } from "@/components/icons";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellNavItem } from "./ApplicationShell";
import { FocusBottomNav, focusBottomDestinations } from "./FocusChrome";

afterEach(cleanup);

const item = (id: ShellNavItem["id"], path: string): ShellNavItem => ({ Icon: Home, id, label: id, path });

describe("Focus phone navigation", () => {
  it("lists only permitted frequent work, then More", () => {
    const labels = (nav: ShellNavItem[]) => focusBottomDestinations({ nav, path: "/", menuOpen: false, onNavigate: vi.fn(), onOpenMenu: vi.fn() }).map((destination) => destination.label);
    expect(labels([item("home", "/"), item("checklist_tasks", "/tasks"), item("notifications", "/notifications")])).toEqual(["Today", "Tasks", "Alerts", "More"]);
    expect(labels([item("checklist_tasks", "/tasks")])).toEqual(["Tasks", "More"]);
    expect(labels([])).toEqual(["More"]);
  });

  it("marks the current page and opens the same drawer from More", () => {
    const onOpenMenu = vi.fn();
    const onNavigate = vi.fn();
    render(<FocusBottomNav menuOpen={false} nav={[item("home", "/"), item("checklist_tasks", "/tasks")]} onNavigate={onNavigate} onOpenMenu={onOpenMenu} path="/tasks" />);
    expect(screen.getByRole("button", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(onOpenMenu).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(onNavigate).toHaveBeenCalledWith("/");
  });
});
