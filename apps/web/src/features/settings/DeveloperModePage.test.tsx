// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SECTION_CONTROLS } from "@jewelos/core";
import { DeveloperModePage } from "./DeveloperModePage";

afterEach(cleanup);

describe("Developer Mode page", () => {
  it("lists sections with switches and shows the chosen section's features and permissions", () => {
    render(<DeveloperModePage controls={DEFAULT_SECTION_CONTROLS} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={() => undefined} saving={false} />);
    expect(screen.getByRole("heading", { name: "Developer Mode" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Attendance" }));
    expect(screen.getByRole("heading", { level: 2, name: "Attendance" })).toBeTruthy();
    expect(screen.getByText("Check in and out")).toBeTruthy();
    expect(screen.getByText("Approve attendance corrections")).toBeTruthy();
  });

  it("asks before switching a section off and saves the change", () => {
    const onSave = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<DeveloperModePage controls={DEFAULT_SECTION_CONTROLS} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={onSave} saving={false} />);
    fireEvent.click(screen.getAllByRole("switch", { name: "Home on or off" })[0]!);
    expect(window.confirm).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ section_availability: expect.objectContaining({ home: false }) }));
  });
});
