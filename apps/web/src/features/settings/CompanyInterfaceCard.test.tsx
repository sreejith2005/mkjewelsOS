// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InterfaceContextValue } from "@/theme/InterfaceContext";

const ui = vi.hoisted(() => ({ value: null as unknown as InterfaceContextValue }));
vi.mock("@/theme/InterfaceContext", () => ({ useInterface: () => ui.value }));

import { CompanyInterfaceCard } from "./CompanyInterfaceCard";

function base(overrides: Partial<InterfaceContextValue> = {}): InterfaceContextValue {
  return {
    applied: "classic", target: "classic", switchPending: false, setting: { interface: "classic", revision: 0 }, readState: "ready", bootstrapping: false,
    previewing: false, recovered: false, canManage: true,
    startPreview: vi.fn(async () => undefined), exitPreview: vi.fn(), applyNow: vi.fn(),
    publish: vi.fn(async () => ({ interface: "focus" as const, revision: 1 })), refresh: vi.fn(async () => undefined), reportFocusFailure: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => { ui.value = base(); });
afterEach(cleanup);

describe("CompanyInterfaceCard", () => {
  it("is not shown to anyone but the Super Admin", () => {
    ui.value = base({ canManage: false });
    const { container } = render(<CompanyInterfaceCard companyName="MK Jewels" />);
    expect(container.textContent).toBe("");
  });

  it("shows the live choice and offers a preview on this device", () => {
    render(<CompanyInterfaceCard companyName="MK Jewels" />);
    expect(screen.getByText("Live for everyone:").parentElement?.textContent).toContain("Classic");
    fireEvent.click(screen.getByRole("radio", { name: /Focus/ }));
    fireEvent.click(screen.getByRole("button", { name: "Preview on this device" }));
    expect(ui.value.startPreview).toHaveBeenCalledWith("focus");
  });

  it("confirms in plain words, publishes once with one request key, and reports only the confirmed result", async () => {
    let finish: (value: { interface: "focus"; revision: number }) => void = () => undefined;
    const publish = vi.fn(() => new Promise<{ interface: "focus"; revision: number }>((resolve) => { finish = resolve; }));
    ui.value = base({ publish });
    render(<CompanyInterfaceCard companyName="MK Jewels" />);
    fireEvent.click(screen.getByRole("radio", { name: /Focus/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to everyone" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Switch everyone at MK Jewels to Focus? People filling a form will finish first.")).toBeTruthy();
    const apply = within(dialog).getByRole("button", { name: "Apply to everyone" });
    fireEvent.click(apply);
    fireEvent.click(apply);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Everyone now sees Focus.")).toBeNull();
    await act(async () => { finish({ interface: "focus", revision: 1 }); await Promise.resolve(); });
    expect(screen.getByText("Everyone now sees Focus.")).toBeTruthy();
  });

  it("offers Switch back to Classic when Focus is live", () => {
    ui.value = base({ setting: { interface: "focus", revision: 1 }, applied: "focus", target: "focus" });
    render(<CompanyInterfaceCard companyName="MK Jewels" />);
    fireEvent.click(screen.getByRole("button", { name: "Switch back to Classic" }));
    expect(within(screen.getByRole("dialog")).getByText("Switch everyone at MK Jewels back to Classic? People filling a form will finish first.")).toBeTruthy();
  });

  it("cannot publish while the server lacks the setting", () => {
    ui.value = base({ readState: "unavailable", setting: null });
    render(<CompanyInterfaceCard companyName="MK Jewels" />);
    fireEvent.click(screen.getByRole("radio", { name: /Focus/ }));
    expect((screen.getByRole("button", { name: "Apply to everyone" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
