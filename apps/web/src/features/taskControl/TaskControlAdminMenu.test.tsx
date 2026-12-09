// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskControlAdminMenu } from "./TaskControlAdminMenu";

afterEach(cleanup);

describe("Task Control admin actions", () => {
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
