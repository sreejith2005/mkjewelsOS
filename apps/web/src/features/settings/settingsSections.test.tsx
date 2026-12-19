// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessContext } from "@jewelos/core";
import { resolveSettingsSection, visibleSettingsSections } from "./settingsSections";

const loaded = vi.hoisted(() => [] as string[]);
vi.mock("./api", () => ({ fetchSettings: vi.fn(async () => { loaded.push("settings"); return new Promise(() => undefined); }), fetchDemoDataPurgeCounts: vi.fn(), purgeDemoData: vi.fn(), saveBranch: vi.fn(), savePreferences: vi.fn(), saveSectionControls: vi.fn(), saveTenant: vi.fn() }));
vi.mock("@/features/settings/ReportDiagnostics", () => ({ ReportDiagnostics: () => { loaded.push("diagnostics"); return <p>Diagnostics</p>; } }));
vi.mock("@/features/daily-checklists/DailyChecklistManager", () => ({ DailyChecklistManager: () => { loaded.push("checklists"); return <p>Checklists</p>; } }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: null, profile: { user_role: "super_admin", tenant_id: "t" }, branch: null, logout: vi.fn() }) }));
vi.mock("@/theme/InterfaceContext", () => ({ useInterface: () => ({ applied: "classic" }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));

const ctx = (role: string, access: AccessContext | null = null) => ({ access, role, focus: false });
afterEach(() => { cleanup(); loaded.length = 0; });

describe("settings sections", () => {
  it("resolves paths, old anchors, the index and forbidden sections", () => {
    expect(resolveSettingsSection("/settings", "", ctx("staff"))).toBeNull();
    expect(resolveSettingsSection("/settings/preferences", "", ctx("staff"))).toBe("preferences");
    expect(resolveSettingsSection("/settings", "#settings-session", ctx("staff"))).toBe("security");
    expect(resolveSettingsSection("/settings/crm-v2", "", ctx("staff"))).toBe("denied");
    expect(resolveSettingsSection("/settings/crm-v2", "", ctx("super_admin"))).toBe("crm-v2");
    expect(resolveSettingsSection("/settings/nope", "", ctx("super_admin"))).toBe("denied");
  });

  it("shows staff only their own sections; Appearance only in Focus", () => {
    const ids = visibleSettingsSections(ctx("staff")).map((section) => section.id);
    expect(ids).toEqual(expect.arrayContaining(["account", "security", "preferences", "calendar", "interface", "organization"]));
    expect(ids).not.toContain("crm-v2");
    expect(ids).not.toContain("data-maintenance");
    expect(ids).not.toContain("diagnostics");
    expect(ids).not.toContain("appearance");
    expect(visibleSettingsSections({ ...ctx("staff"), focus: true }).map((section) => section.id)).toContain("appearance");
  });

  it("mounts and loads only the open section", async () => {
    const { SettingsPage } = await import("@/pages/SettingsPage");
    render(<SettingsPage onNavigate={() => undefined} path="/settings/diagnostics" />);
    expect(await screen.findByText("Diagnostics")).toBeTruthy();
    expect(loaded).toEqual(["diagnostics"]);
    cleanup(); loaded.length = 0;
    render(<SettingsPage onNavigate={() => undefined} path="/settings/preferences" />);
    expect(screen.getByRole("heading", { name: "My preferences" })).toBeTruthy();
    expect(loaded).toEqual(["settings"]);
  });
});
