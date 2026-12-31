// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    render(<AfterCallSheet target={{ ...target, record: call() }} />);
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

  const linked = (extra: Partial<CallRecord> = {}) => call({ interaction_form: { id: "f1", name: "Zzq Call form" }, ...extra });
  it("shows only the linked form, none of JewelOS's own questions (owner 2026-12-31)", async () => {
    mocks.loadCall.mockResolvedValue(linked());
    render(<AfterCallSheet target={target} />);
    await screen.findByTestId("call-form");
    expect(screen.getByRole("dialog", { name: "Zzq Call form" })).toBeTruthy();
    for (const name of ["Outcome", "Interest"]) expect(screen.queryByRole("group", { name })).toBeNull();
    expect(screen.queryByPlaceholderText(/bridal sets/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save call" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: "Follow-up" }) as HTMLInputElement).checked).toBe(false);
  });

  it("Send form saves the call with it, with what the phone saw as its outcome", async () => {
    mocks.loadCall.mockResolvedValue(linked({ answered: false, duration_seconds: 0 }));
    openCallSheet(target);
    render(<AfterCallSheet target={target} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
    expect(mocks.saveCall).toHaveBeenCalledWith("c1", { outcome: "no_answer", interest: null, notes: "", follow_up: null, form_submission_id: "sub-1" }, "v1");
    await waitFor(() => expect(callSessionState().sheet).toBeNull());
  });

  it("reads the phone's answer again when the call was still going as the form opened", async () => {
    mocks.loadCall.mockResolvedValueOnce(linked({ status: "dialing", answered: null, duration_seconds: null })).mockResolvedValue(linked({ answered: false, duration_seconds: 0 }));
    render(<AfterCallSheet target={target} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
    expect(mocks.saveCall.mock.calls[0]![1]).toMatchObject({ outcome: "no_answer" });
  });

  it("adds a follow-up when the person ticks it", async () => {
    mocks.loadCall.mockResolvedValue(linked());
    render(<AfterCallSheet target={target} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Follow-up" }));
    fireEvent.click(screen.getByRole("button", { name: /Change the follow-up/ }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2099-01-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(1));
    expect(mocks.saveCall.mock.calls[0]![1]).toMatchObject({ follow_up: { kind: "hot", due_at: "2099-01-02T05:30:00.000Z" } });
  });

  it("never sends the form twice when only saving the call failed", async () => {
    mocks.loadCall.mockResolvedValue(linked());
    mocks.saveCall.mockRejectedValueOnce(new Error("No connection"));
    render(<AfterCallSheet target={target} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send form" }));
    expect(await screen.findByText("No connection")).toBeTruthy();
    expect(screen.queryByTestId("call-form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(mocks.saveCall).toHaveBeenCalledTimes(2));
    expect(mocks.saveCall.mock.calls[1]![1]).toMatchObject({ form_submission_id: "sub-1" });
  });

  it("from the queue, sending the form counts down to the next client", async () => {
    mocks.loadCall.mockResolvedValue(linked({ list_item_id: "i1", list: { id: "l1", code: "MKCL-1", name: "Bridal", form_template_id: null, form_name: null } }));
    mocks.saveCall.mockResolvedValue({ call: call({ status: "saved" }), next: { id: "i2", list_id: "l1", client: { code: "MKC-102", name: "Zzq Meena" } } });
    render(<AfterCallSheet target={{ ...target, fromQueue: true }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send form" }));
    await waitFor(() => expect(callSessionState().countdown?.item).toMatchObject({ id: "i2" }));
  });

  it("asks JewelOS's own questions when the form is not there for this person", async () => {
    mocks.loadCall.mockResolvedValue(linked());
    render(<AfterCallSheet target={target} />);
    await screen.findByTestId("call-form");
    act(() => (form.props?.onMissing as () => void)());
    expect(screen.getAllByRole("group", { name: "Outcome" }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("call-form")).toBeNull();
    expect(screen.getByRole("button", { name: "Save call" })).toBeTruthy();
  });

  it("asks once before leaving answers typed in an unsent form", async () => {
    mocks.loadCall.mockResolvedValue(linked());
    openCallSheet(target);
    render(<AfterCallSheet target={target} />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Ravi" } });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(await screen.findByText(/Zzq Call form has not been sent/)).toBeTruthy();
    expect(callSessionState().sheet).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(callSessionState().sheet).toBeNull();
    expect(mocks.saveCall).not.toHaveBeenCalled();
  });
});
