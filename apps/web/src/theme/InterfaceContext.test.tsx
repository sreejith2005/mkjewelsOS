// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  auth: null as null | { status: string; profile: { id: string; tenant_id: string } | null; access: { baseRole: string } | null },
  read: vi.fn(),
  publish: vi.fn(),
  refreshers: [] as Array<() => unknown>,
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => state.auth }));
vi.mock("@jewelos/data/settings/companyInterface", () => ({ readCompanyInterface: state.read }));
vi.mock("@jewelos/data/settings/companyInterfacePublish", () => ({ publishCompanyInterface: state.publish }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({
  useTenantRealtimeRefresh: ({ refresh }: { refresh: () => unknown }) => { state.refreshers.push(refresh); return () => undefined; },
}));

import { ThemeProvider } from "./ThemeContext";
import { InterfaceProvider, isUnsafeToSwitch, registerFocusPreload, useInterface } from "./InterfaceContext";

function Probe() {
  const ui = useInterface();
  return <div>
    <p data-testid="applied">{ui.applied}</p>
    <p data-testid="pending">{String(ui.switchPending)}</p>
    <p data-testid="previewing">{String(ui.previewing)}</p>
    <p data-testid="recovered">{String(ui.recovered)}</p>
    <button onClick={() => void ui.startPreview("focus")} type="button">preview</button>
    <button onClick={ui.exitPreview} type="button">exit</button>
  </div>;
}

const staff = () => ({ status: "authenticated", profile: { id: "u-staff", tenant_id: "t1" }, access: { baseRole: "staff" } });
const owner = () => ({ status: "authenticated", profile: { id: "u-owner", tenant_id: "t1" }, access: { baseRole: "super_admin" } });

async function mount() {
  const view = render(<ThemeProvider><InterfaceProvider><Probe /></InterfaceProvider></ThemeProvider>);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return view;
}

let unregister: (() => void) | null = null;
beforeEach(() => {
  state.read.mockReset();
  state.publish.mockReset();
  state.refreshers = [];
  sessionStorage.clear();
  unregister = registerFocusPreload(() => Promise.resolve());
});
afterEach(() => { cleanup(); unregister?.(); vi.useRealTimers(); delete document.documentElement.dataset.interface; });

describe("InterfaceProvider", () => {
  it("is Classic before sign-in and never asks the server", async () => {
    state.auth = { status: "signed_out", profile: null, access: null };
    await mount();
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    expect(document.documentElement.dataset.interface).toBeUndefined();
    expect(state.read).not.toHaveBeenCalled();
  });

  it("applies the company's Focus for ordinary staff, on the root, after loading its code", async () => {
    state.auth = staff();
    state.read.mockResolvedValue({ status: "ok", setting: { interface: "focus", revision: 1 } });
    await mount();
    expect(screen.getByTestId("applied").textContent).toBe("focus");
    expect(document.documentElement.dataset.interface).toBe("focus");
    expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
  });

  it("stays on Classic when the server does not have the setting yet", async () => {
    state.auth = staff();
    state.read.mockResolvedValue({ status: "unavailable" });
    await mount();
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    // Later refreshes do not keep asking a server that lacks the setting.
    await act(async () => { await state.refreshers.at(-1)?.(); });
    expect(state.read).toHaveBeenCalledTimes(1);
  });

  it("fails closed to Classic when the account may not read it", async () => {
    state.auth = staff();
    state.read.mockResolvedValue({ status: "denied" });
    await mount();
    expect(screen.getByTestId("applied").textContent).toBe("classic");
  });

  it("keeps the last valid choice through a transient failure", async () => {
    state.auth = staff();
    state.read.mockResolvedValueOnce({ status: "ok", setting: { interface: "focus", revision: 2 } }).mockRejectedValueOnce(new Error("offline"));
    await mount();
    await act(async () => { await state.refreshers.at(-1)?.(); });
    expect(screen.getByTestId("applied").textContent).toBe("focus");
  });

  it("ignores an older answer that arrives late", async () => {
    state.auth = staff();
    let resolveLate: (value: unknown) => void = () => undefined;
    state.read
      .mockImplementationOnce(() => new Promise((resolve) => { resolveLate = resolve; }))
      .mockResolvedValueOnce({ status: "ok", setting: { interface: "classic", revision: 5 } });
    await mount();
    await act(async () => { await state.refreshers.at(-1)?.(); });
    await act(async () => { resolveLate({ status: "ok", setting: { interface: "focus", revision: 4 } }); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("classic");
  });

  it("waits while someone is typing, with a notice, then switches", async () => {
    state.auth = staff();
    state.read.mockResolvedValueOnce({ status: "ok", setting: { interface: "classic", revision: 1 } }).mockResolvedValueOnce({ status: "ok", setting: { interface: "focus", revision: 2 } });
    const input = document.createElement("input");
    document.body.append(input);
    await mount();
    input.focus();
    expect(isUnsafeToSwitch()).toBe(true);
    vi.useFakeTimers();
    await act(async () => { await state.refreshers.at(-1)?.(); });
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    expect(screen.getByTestId("pending").textContent).toBe("true");
    input.blur();
    await act(async () => { vi.advanceTimersByTime(1_600); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("focus");
    input.remove();
  });

  it("lets only the Super Admin preview, and only on this device's session", async () => {
    state.auth = owner();
    state.read.mockResolvedValue({ status: "ok", setting: { interface: "classic", revision: 0 } });
    await mount();
    await act(async () => { screen.getByText("preview").click(); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("focus");
    expect(screen.getByTestId("previewing").textContent).toBe("true");
    expect(JSON.parse(sessionStorage.getItem("jewelos-interface-preview") ?? "{}")).toMatchObject({ interface: "focus", userId: "u-owner" });
    await act(async () => { screen.getByText("exit").click(); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    expect(sessionStorage.getItem("jewelos-interface-preview")).toBeNull();
  });

  it("ignores and clears another person's stored preview", async () => {
    sessionStorage.setItem("jewelos-interface-preview", JSON.stringify({ interface: "focus", userId: "u-owner", tenantId: "t1" }));
    state.auth = staff();
    state.read.mockResolvedValue({ status: "ok", setting: { interface: "classic", revision: 0 } });
    await mount();
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    expect(sessionStorage.getItem("jewelos-interface-preview")).toBeNull();
  });

  it("does not let a staff member start a preview", async () => {
    state.auth = staff();
    state.read.mockResolvedValue({ status: "ok", setting: { interface: "classic", revision: 0 } });
    await mount();
    await act(async () => { screen.getByText("preview").click(); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("classic");
  });

  it("falls back to Classic on this device when Focus code cannot load", async () => {
    unregister?.();
    unregister = registerFocusPreload(() => Promise.reject(new Error("Failed to fetch dynamically imported module")));
    state.auth = staff();
    state.read.mockResolvedValue({ status: "ok", setting: { interface: "focus", revision: 3 } });
    await mount();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByTestId("applied").textContent).toBe("classic");
    expect(screen.getByTestId("recovered").textContent).toBe("true");
  });
});
