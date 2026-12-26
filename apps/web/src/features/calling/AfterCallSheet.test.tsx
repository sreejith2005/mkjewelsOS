// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallRecord } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ loadCall: vi.fn(), saveCall: vi.fn(), logWhatsAppMessage: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => mocks);
const form = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock("./CallForm", () => ({ CallForm: (props: { templateId: string; onEdited?: (edited: boolean) => void; onSubmitted: (id: string) => void }) => {
  form.props = props;
  // A real inner form: its submit must never reach the sheet's own form.
  return <form data-testid="call-form-box" onSubmit={(event) => { event.preventDefault(); props.onSubmitted("sub-1"); }}>
    <span data-testid="call-form">{props.templateId}</span>
    <input aria-label="Name" onChange={() => props.onEdited?.(true)} />
    <button type="submit">Send form</button>
  </form>;
} }));
import { AfterCallSheet, indiaMoment, indiaParts } from "./AfterCallSheet";
import { callSessionState, openCallSheet, resetCallSessionForTests } from "./callSession";

const call = (extra: Partial<CallRecord> = {}): CallRecord => ({
  id: "c1", code: "MKCALL-100001", direction: "outbound", status: "ended", phone: "919820058701",
  client: { code: "MKC-101", name: "Zzq Ravi", do_not_call: false }, staff: "Asha", staff_id: "p1",
  dialed_at: "2026-12-19T06:00:00Z", started_at: "2026-12-19T06:00:05Z", ended_at: "2026-12-19T06:01:10Z",
  answered: true, duration_seconds: 65, recording_status: "pending", recording_path: null,
  outcome: null, interest: null, outcome_label: null, device_outcome: "Answered · 1m 5s", notes: null, saved_at: null,
  interaction_code: "MKI-1", follow_up: null, list: null, list_item_id: null, form_submission_id: null, ...extra,
});
const target = { callId: "c1", store: "v1" as const, clientCode: "MKC-101", clientName: "Zzq Ravi", fromQueue: false };

beforeEach(() => { resetCallSessionForTests(); mocks.saveCall.mockResolvedValue({ call: call({ status: "saved" }), next: null }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("after-call sheet", () => {
  it("opens on what the phone saw and offers a follow-up for a hot client", async () => {
    mocks.loadCall.mockResolvedValue(call());
    openCallSheet(target);
    render(<AfterCallSheet target={target} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Connected" }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByTestId("call-facts").textContent).toContain("Answered · 1m 5s");
    expect(screen.getByText("Recording uploading")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hot" }));
    expect((screen.getByRole("checkbox", { name: "Follow-up" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/bridal sets/), { target: { value: "Wants the bridal set" } });
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalled());
    const [, sheet, store] = mocks.saveCall.mock.calls[0]!;
    expect(store).toBe("v1");
    expect(sheet).toMatchObject({ outcome: "connected", interest: "hot", notes: "Wants the bridal set", follow_up: { kind: "hot", reason: "Wants the bridal set" } });
    expect(callSessionState().sheet).toBeNull();
  });

  it("shows the call the server already answered with at once, without reading it again (0633)", () => {
    render(<AfterCallSheet target={{ ...target, record: call({ interaction_form: { id: "form-1", name: "Interaction Form" } }) }} />);
    expect(screen.getByRole("button", { name: "Connected" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Save call" })).toBeTruthy();
    expect(mocks.loadCall).not.toHaveBeenCalled();
  });

  it("drops interest for a call that did not connect, and suggests trying again", async () => {
    mocks.loadCall.mockResolvedValue(call({ answered: false, duration_seconds: 0, device_outcome: "Not answered", recording_status: "none" }));
    render(<AfterCallSheet target={target} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "No answer" }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByRole("group", { name: "Interest" })).toBeNull();
    expect((screen.getByRole("combobox", { name: "Kind" }) as HTMLSelectElement).value).toBe("retry");
  });

  it("from the queue saves and starts the countdown to the next client", async () => {
    mocks.loadCall.mockResolvedValue(call({ list_item_id: "i1", list: { id: "l1", code: "MKCL-1001", name: "Bridal", form_template_id: null, form_name: null } }));
    const next = { id: "i2", list_id: "l1", client: { code: "MKC-102", name: "Zzq Meena" } };
    mocks.saveCall.mockResolvedValue({ call: call({ status: "saved" }), next });
    render(<AfterCallSheet target={{ ...target, fromQueue: true }} />);
    await waitFor(() => screen.getByRole("button", { name: "Save and call next" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and call next" }));
    await waitFor(() => expect(callSessionState().countdown?.item).toMatchObject({ id: "i2" }));
  });
});

describe("India times", () => {
  it("shows an instant as its day and time in India and back", () => {
    expect(indiaParts(new Date("2026-12-21T05:30:00Z"))).toEqual({ day: "2026-12-21", time: "11:00" });
    expect(indiaMoment("2026-12-21", "11:00")).toBe("2026-12-21T05:30:00.000Z");
  });

  it("shows a WhatsApp call and its offer, and sends a thank-you that is saved on the Timeline", async () => {
    mocks.loadCall.mockResolvedValue(call({ channel: "whatsapp", offer: { id: "o1", name: "Diwali offer" }, answered: null as unknown as boolean, device_outcome: "Called on WhatsApp", duration_seconds: null }));
    mocks.logWhatsAppMessage.mockResolvedValue({ dial: "+919820058701" });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openCallSheet(target);
    render(<AfterCallSheet target={target} />);
    await waitFor(() => expect(screen.getByTestId("call-facts").textContent).toContain("WhatsApp"));
    expect(screen.getByTestId("call-facts").textContent).toContain("Diwali offer");
    fireEvent.click(screen.getByRole("button", { name: "Connected" }));
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp message" }));
    expect((screen.getByRole("textbox", { name: "WhatsApp message" }) as HTMLTextAreaElement).value).toContain("Thank you for your time, Zzq. As we discussed, the Diwali offer is on now.");
    fireEvent.click(screen.getByRole("button", { name: "Send on WhatsApp" }));
    await waitFor(() => expect(mocks.logWhatsAppMessage).toHaveBeenCalledWith("MKC-101", expect.stringContaining("Diwali offer"), "c1"));
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/919820058701\?text=Thank%20you/), "_blank", "noopener,noreferrer"));
    expect(screen.getByRole("status").textContent).toBe("Saved on the Timeline");
    open.mockRestore();
  });

  it("opens the linked interaction form at once (migration 0595)", async () => {
    mocks.loadCall.mockResolvedValue(call({ interaction_form: { id: "f1", name: "Zzq Call form" } }));
    render(<AfterCallSheet target={target} />);
    expect((await screen.findByTestId("call-form")).textContent).toBe("f1");
  });

  it("gives the form the call's number, client, CRM and the linked form's choices (0624)", async () => {
    mocks.loadCall.mockResolvedValue(call({ interaction_form: { id: "f1", name: "Zzq Call form", autofill: { profile_user: null } } }));
    render(<AfterCallSheet target={target} />);
    await screen.findByTestId("call-form");
    expect(form.props).toMatchObject({ call: { phone: "919820058701", clientName: "Zzq Ravi", store: "v1" }, autofill: { profile_user: null } });
  });

  it("a list's own form never takes the linked form's choices", async () => {
    mocks.loadCall.mockResolvedValue(call({ list: { id: "l1", code: "MKCL-1", name: "Bridal", form_template_id: "lf", form_name: "List form" }, interaction_form: { id: "f1", name: "Zzq Call form", autofill: { call_phone: null } } }));
    render(<AfterCallSheet target={target} />);
    expect((await screen.findByTestId("call-form")).textContent).toBe("lf");
    expect(form.props?.autofill).toBeUndefined();
  });

  it("Send form sends the form without saving the call", async () => {
    mocks.loadCall.mockResolvedValue(call({ interaction_form: { id: "f1", name: "Zzq Call form" } }));
    render(<AfterCallSheet target={target} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send form" }));
    expect(await screen.findByText(/Zzq Call form sent/)).toBeTruthy();
    expect(mocks.saveCall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
    expect(mocks.saveCall.mock.calls[0]![1]).toMatchObject({ form_submission_id: "sub-1" });
  });

  it("asks once before leaving answers typed in an unsent form", async () => {
    mocks.loadCall.mockResolvedValue(call({ interaction_form: { id: "f1", name: "Zzq Call form" } }));
    render(<AfterCallSheet target={target} />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Ravi" } });
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    expect(await screen.findByText(/Zzq Call form has not been sent/)).toBeTruthy();
    expect(mocks.saveCall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
    expect(mocks.saveCall.mock.calls[0]![1]).toMatchObject({ form_submission_id: null });
  });

  it("does not ask when the form was not touched", async () => {
    mocks.loadCall.mockResolvedValue(call({ interaction_form: { id: "f1", name: "Zzq Call form" } }));
    render(<AfterCallSheet target={target} />);
    await screen.findByTestId("call-form");
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
  });
});
