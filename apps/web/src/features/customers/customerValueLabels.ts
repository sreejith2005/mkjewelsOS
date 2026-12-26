import { customerCodeFallbackLabel } from "@jewelos/core";

/** Labels of reference codes seen in value pickers, so chips read well while the picker itself is not loaded. */
const labels = new Map<string, string>();
export function rememberValueLabel(code: string, label: string): void { labels.set(code, label); }
export function customerValueLabel(item: string): string {
  return labels.get(item) ?? (item.includes(":") || item.startsWith("@") ? customerCodeFallbackLabel(item) : item);
}
