// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reveal: vi.fn(), lookupForm: vi.fn() }));
vi.mock("@jewelos/data/customers/api", () => ({ revealCustomerPhones: mocks.reveal, lookupCustomerForForm: mocks.lookupForm }));

import { PhoneRevealControl, usePhoneReveal } from "./usePhoneReveal";
import { customerFormServices } from "./formLookup";

function Harness({ phones, canReveal = true }: { phones: readonly { phone: string; kind: string }[]; canReveal?: boolean }) {
  const reveal = usePhoneReveal("MKC-100001", phones);
  return (
    <div>
      <p data-testid="phones">{reveal.phones.map((item) => item.phone).join(",")}</p>
      <PhoneRevealControl canReveal={canReveal} reveal={reveal} />
    </div>
  );
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

it("shows the full numbers for the seconds the server gives, then hides them again", async () => {
  mocks.reveal.mockResolvedValue({ client_code: "MKC-100001", seconds: 30, left: 49, phones: [{ phone: "919820052801", kind: "primary" }] });
  render(<Harness phones={[{ phone: "••••••2801", kind: "primary" }]} />);
  expect(screen.getByTestId("phones").textContent).toBe("••••••2801");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Show number" })); });
  expect(mocks.reveal).toHaveBeenCalledWith("MKC-100001");
  expect(screen.getByTestId("phones").textContent).toBe("919820052801");
  expect(screen.getByRole("status").textContent).toContain("49 left today");
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByTestId("phones").textContent).toBe("••••••2801");
});

it("says why it failed, for example the daily limit", async () => {
  mocks.reveal.mockRejectedValue(new Error("Daily limit of 50 numbers reached"));
  render(<Harness phones={[{ phone: "••••••2801", kind: "primary" }]} />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Show number" })); });
  expect(screen.getByRole("alert").textContent).toBe("Daily limit of 50 numbers reached");
  expect(screen.getByTestId("phones").textContent).toBe("••••••2801");
});

it("offers nothing when the numbers are already full, and no button without the permission", () => {
  const { rerender } = render(<Harness phones={[{ phone: "919820052801", kind: "primary" }]} />);
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<Harness canReveal={false} phones={[{ phone: "••••••2801", kind: "primary" }]} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("Numbers show their last 4 digits.")).toBeTruthy();
});

it("never fills a masked number into a form", async () => {
  mocks.lookupForm.mockResolvedValue({ primary_name: "Asha Mehta", billing_phone: "••••••1009" });
  const found = await customerFormServices.lookup("client_phone", "9820052801");
  expect(found?.details).toEqual({ primary_name: "Asha Mehta" });
});
