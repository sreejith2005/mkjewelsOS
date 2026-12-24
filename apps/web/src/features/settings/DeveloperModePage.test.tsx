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

  it("switches one CRM's page off without touching the other CRM or any permission", () => {
    const onSave = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<DeveloperModePage controls={DEFAULT_SECTION_CONTROLS} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={onSave} saving={false} />);
    fireEvent.click(screen.getByRole("button", { name: "CRM" }));
    fireEvent.click(screen.getByRole("switch", { name: "Offer Gift Data in CRM V1 on or off" }));
    const saved = onSave.mock.calls[0]![0];
    expect(saved.feature_availability["crm.v1.gifts"]).toBe(false);
    expect(saved.feature_availability["crm.v2.gifts"]).toBe(true);
    expect(saved.section_availability).toEqual(DEFAULT_SECTION_CONTROLS.section_availability);
  });

  it("shows parts closed by a CRM switched off, and keeps their own switches", () => {
    const controls = { ...DEFAULT_SECTION_CONTROLS, feature_availability: { ...DEFAULT_SECTION_CONTROLS.feature_availability, "crm.v1": false } };
    render(<DeveloperModePage controls={controls} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={() => undefined} saving={false} />);
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    expect(screen.getAllByText("Closed by CRM V1").length).toBeGreaterThan(3);
    expect(screen.getByRole("switch", { name: "Offer Gift Data in CRM V1 on or off" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("· 1 off")).toBeTruthy();
  });

  it("finds a section by the name of a tab inside it", () => {
    render(<DeveloperModePage controls={DEFAULT_SECTION_CONTROLS} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={() => undefined} saving={false} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find a section or part" }), { target: { value: "salary" } });
    expect(screen.getByRole("heading", { level: 2, name: "Attendance" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Salary in Attendance on or off" })).toBeTruthy();
  });

  it("lists the same sections as the app: Availability is inside Attendance, not a section of its own", () => {
    render(<DeveloperModePage controls={DEFAULT_SECTION_CONTROLS} onBack={() => undefined} onOpenPermissions={() => undefined} onSave={() => undefined} saving={false} />);
    expect(screen.queryByRole("button", { name: /^Availability/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Attendance/ }));
    expect(screen.getByRole("switch", { name: "Working status in Team on or off" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Leave in Attendance on or off" })).toBeTruthy();
  });
});
