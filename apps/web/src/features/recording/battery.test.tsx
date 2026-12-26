// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBatteryReport } from "./battery";

function Phone({ active, report }: { active: boolean; report: (percent: number, charging: boolean) => Promise<void> }) { useBatteryReport(active, report); return null; }
const withBattery = (battery: EventTarget & { level: number; charging: boolean }) => Object.defineProperty(navigator, "getBattery", { configurable: true, value: async () => battery });
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "getBattery"); });

describe("battery reports while recording", () => {
  it("sends the level, again when the charger changes, and stops with the recording", async () => {
    const battery = Object.assign(new EventTarget(), { level: 0.42, charging: false }); withBattery(battery); const report = vi.fn(async () => undefined);
    const { rerender } = render(<Phone active report={report} />); await waitFor(() => expect(report).toHaveBeenCalledWith(42, false));
    battery.charging = true; battery.dispatchEvent(new Event("chargingchange")); expect(report).toHaveBeenLastCalledWith(42, true);
    rerender(<Phone active={false} report={report} />); battery.dispatchEvent(new Event("chargingchange")); expect(report).toHaveBeenCalledTimes(2);
  });
  it("sends nothing when not recording or when the browser cannot tell", async () => {
    const report = vi.fn(async () => undefined); render(<Phone active report={report} />);
    withBattery(Object.assign(new EventTarget(), { level: 1, charging: true })); render(<Phone active={false} report={report} />); await Promise.resolve(); expect(report).not.toHaveBeenCalled();
  });
});
