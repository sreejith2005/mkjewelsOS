// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ value: null as null | { profile: { employee_name: string; employee_code: string } } }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => auth.value }));

import { CustomerWatermark } from "./CustomerWatermark";

afterEach(() => { cleanup(); auth.value = null; });

it("repeats the viewer's name and code, never blocks clicks and is hidden from screen readers", () => {
  auth.value = { profile: { employee_name: "Riya Shah", employee_code: "E1042" } };
  render(<CustomerWatermark />);
  const mark = screen.getByTestId("customer-watermark");
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  expect(mark.className).toContain("pointer-events-none");
  expect(mark.textContent).toContain("Riya Shah · E1042");
});

it("shows nothing before sign-in", () => {
  render(<CustomerWatermark />);
  expect(screen.queryByTestId("customer-watermark")).toBeNull();
});
