// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CollapsibleFilters } from "./CollapsibleFilters";

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("CollapsibleFilters", () => {
  it("starts closed with a summary, opens and closes from one button, and remembers it", () => {
    render(<CollapsibleFilters id="test" summary="Today · All branches"><label>Branch<select /></label></CollapsibleFilters>);
    // The summary shows as one chip per applied filter.
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText("All branches")).toBeTruthy();
    expect(screen.queryByLabelText("Branch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByLabelText("Branch")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe("true");
    cleanup();
    render(<CollapsibleFilters id="test"><label>Branch<select /></label></CollapsibleFilters>);
    expect(screen.getByLabelText("Branch")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.queryByLabelText("Branch")).toBeNull();
  });
});
