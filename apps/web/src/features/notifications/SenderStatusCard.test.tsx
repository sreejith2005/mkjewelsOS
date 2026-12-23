// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ load: vi.fn(), start: vi.fn() }));
vi.mock("@jewelos/data/notifications/sender", () => ({ loadSenderStatus: api.load, startSender: api.start }));
import { SenderStatusCard } from "./SenderStatusCard";

const status = { started: false, email_ready: false, last_run_at: null, last_error: null, can_start: true, emails_sent: 0, emails_waiting: 0, emails_failed: 0, people: 9, people_with_phone: 2, without_email: ["Asha"] };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("starts sending and says where the test email went", async () => {
  api.load.mockResolvedValueOnce(status).mockResolvedValueOnce({ ...status, started: true, email_ready: true });
  api.start.mockResolvedValue({ started: true, email_ready: true, email_error: null, test_sent_to: "owner@shop.example" });
  render(<SenderStatusCard />);
  expect(await screen.findByText("No official email in Users: Asha")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("Phone alerts and email are on. A test email was sent to owner@shop.example.")).toBeTruthy();
});

it("shows what is wrong with email, and no button without the right", async () => {
  api.load.mockResolvedValue({ ...status, can_start: false, last_error: "The email account refused the sign-in." });
  render(<SenderStatusCard />);
  expect(await screen.findByText("The email account refused the sign-in.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
