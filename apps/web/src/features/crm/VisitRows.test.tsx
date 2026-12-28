// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmVisitRow } from "./api";

const mocks = vi.hoisted(() => ({ extras: vi.fn(), file: vi.fn(async (id: string) => `https://files.test/${id}.jpg`) }));
vi.mock("./api", () => ({ loadCrmVisitExtras: mocks.extras }));
vi.mock("@jewelos/data/forms/api", () => ({ signedFormFileUrl: mocks.file }));
vi.mock("@/features/customers/useVerifyStatuses", () => ({ useVerifyStatuses: () => ({}) }));
vi.mock("@/features/customers/KeptOutTag", () => ({ KeptOutTag: () => null }));
import { VisitRows } from "./VisitRows";

const row: CrmVisitRow = { client_code: "MKC-1", client_name: "ASHA", interaction_code: "MKI-1", occurred_at: "2026-12-26T14:29:00Z", branch: "Bandra", crm: "Not recorded", salesperson: "NEHA RAO", status: "No" };
const show = (rows: CrmVisitRow[] = [row]) => render(<VisitRows empty="None" navigate={() => {}} rows={rows} />);
beforeEach(() => { mocks.extras.mockReset().mockResolvedValue({}); mocks.file.mockClear(); });
afterEach(cleanup);

describe("a visit in a list (0659)", () => {
  it("says who, when, what kind, where, with whom, how it ended and why, with its photos", async () => {
    mocks.extras.mockResolvedValue({ "MKI-1": { phone: "919820012345", channel: "exhibition", crm: "RIYA SHAH", reason: "WANT READY PIECE", remark: "Will come on Sunday", files: [{ field: "remark_photos", id: "f1", mime: "image/jpeg" }, { field: "thank_you_note", url: "https://drive.google.com/x" }] } });
    const { container } = show();
    await waitFor(() => expect(container.textContent).toContain("+91 98200 12345"));
    for (const text of ["ASHA", "MKC-1", "26 Dec 2026", "Exhibition", "Bandra", "Riya Shah", "Neha Rao", "Reason: Want ready piece", "Remark: Will come on Sunday"]) expect(container.textContent).toContain(text);
    expect(screen.getByRole("link", { name: "Thank you note" }).getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(screen.getByRole("button", { name: "Open photo" }));
    expect((await screen.findByRole("img", { name: "Photo" })).getAttribute("src")).toBe("https://files.test/f1.jpg");
  });
  it("works without the extras: before the migration, or when they cannot be read", async () => {
    mocks.extras.mockRejectedValue(new Error("Could not find the function"));
    const { container } = show();
    await waitFor(() => expect(mocks.extras).toHaveBeenCalledWith(["MKI-1"], undefined));
    for (const text of ["ASHA", "MKC-1", "Store visit", "Not recorded", "No photo"]) expect(container.textContent).toContain(text);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("asks once for the visits on screen, and not for a client without a visit", async () => {
    show([row, { ...row, client_code: "MKC-2" }, { ...row, client_code: "MKC-3", interaction_code: null }]);
    await waitFor(() => expect(mocks.extras).toHaveBeenCalledTimes(1));
    expect(mocks.extras).toHaveBeenCalledWith(["MKI-1"], undefined);
    expect(screen.getByText(/^Added/)).toBeTruthy();
  });
});
