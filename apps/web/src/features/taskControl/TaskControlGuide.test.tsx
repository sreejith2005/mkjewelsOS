// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskControlAdminMenu, TaskControlGuide } from "./TaskControlGuide";

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("Task Control help and admin actions", () => {
  it("explains each tab in plain words and remembers when it is hidden", () => {
    render(<TaskControlGuide />);
    expect(screen.getByText(/Start here: who is behind today/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide the guide" }));
    expect(screen.queryByText(/Start here/)).toBeNull();
    cleanup();
    render(<TaskControlGuide />);
    fireEvent.click(screen.getByRole("button", { name: "How to use Task Control" }));
    expect(screen.getByText(/Start here/)).toBeTruthy();
  });

  it("keeps the irreversible actions behind one menu", () => {
    const deleteAll = vi.fn();
    const reset = vi.fn();
    render(<TaskControlAdminMenu onDeleteAll={deleteAll} onResetStatistics={reset} />);
    expect(screen.queryByRole("menuitem", { name: /Delete all tasks/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Admin actions/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete all tasks/ }));
    expect(deleteAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Admin actions/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Reset task statistics/ }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
