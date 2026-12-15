import { NativeModules } from "react-native";
import { screenProtectedPath } from "./webShellBridge";

interface ScreenProtectionNative { setProtected(on: boolean): void }
// React Native's native module registry is untyped; check the method before use.
const candidate: unknown = NativeModules.JewelOSScreenProtection;
const module: ScreenProtectionNative | null =
  candidate && typeof candidate === "object" && "setProtected" in candidate && typeof candidate.setProtected === "function"
    ? candidate as ScreenProtectionNative : null;

let current: boolean | null = null;

/** Turns screenshot protection on for customer pages and off elsewhere; only changes are sent. */
export function protectScreenFor(url: string, origin: string): void {
  const on = screenProtectedPath(url, origin);
  if (on === current || !module) return;
  current = on;
  module.setProtected(on);
}
