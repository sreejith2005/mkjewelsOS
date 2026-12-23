import { afterEach, vi } from "vitest";
import { resetBackStackForTests } from "@/lib/backStack";

// Each test starts like a freshly opened page: no steps recorded by an earlier test (lib/backStack).
afterEach(async () => {
  if (typeof window === "undefined") return;
  // Let a Back started by the previous test's closing popups finish first.
  if (!vi.isFakeTimers()) await new Promise((resolve) => setTimeout(resolve, 0));
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${window.location.hash}`);
  resetBackStackForTests();
});
