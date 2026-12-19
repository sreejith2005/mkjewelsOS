// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallList, CallOptions } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ uploadCallList: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => mocks);
import { CallUploadDrawer } from "./CallUploadDrawer";

const options: CallOptions = { can_make: true, can_manage: false, can_review: false, can_upload: true, me: "p0",
  staff: [{ id: "p1", name: "Asha" }, { id: "p2", name: "Bina" }], forms: [], offers: [] };
const file = (text: string, name = "diwali.csv") => new File([text], name, { type: "text/csv" });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("calling list upload", () => {
  it("reads the file, shows what it found, and uploads into a new list shared among the people chosen", async () => {
    mocks.uploadCallList.mockResolvedValue({ list_id: "l1", list_code: "MKCL-100001", upload_id: "u1", rows: 2, added: 1, new_clients: 1, skipped: 1,
      problems: [{ row: 2, problem: "Not a valid mobile number", value: "12" }], by_person: [{ name: "Asha", count: 1 }] });
    const onDone = vi.fn();
    render(<CallUploadDrawer lists={[] as CallList[]} onClose={() => {}} onDone={onDone} options={options} />);
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file("Client Name,Number,Offer,Assigned To\nZzq Ravi,9820058901,Diwali offer,Asha\nZzq Mira,12,Diwali offer,\n")] } });
    await waitFor(() => expect(screen.getByTestId("call-upload-preview").textContent).toContain("2 rows in diwali.csv"));
    expect((screen.getByPlaceholderText("Diwali offer calls") as HTMLInputElement).value).toBe("diwali");
    fireEvent.click(screen.getByRole("checkbox", { name: "Bina" }));
    fireEvent.click(screen.getByRole("button", { name: "Upload 2 rows" }));
    await waitFor(() => expect(mocks.uploadCallList).toHaveBeenCalled());
    expect(mocks.uploadCallList.mock.calls[0]![0]).toMatchObject({ list: { name: "diwali", purpose: "offer" }, fileName: "diwali.csv", spread: ["p2"],
      rows: [{ name: "Zzq Ravi", phone: "9820058901", offer: "Diwali offer", user: "Asha" }, { name: "Zzq Mira", phone: "12", offer: "Diwali offer", user: "" }] });
    await waitFor(() => expect(screen.getByTestId("call-upload-result").textContent).toContain("1 of 2 rows added to MKCL-100001"));
    expect(screen.getByTestId("call-upload-result").textContent).toContain("Row 2: Not a valid mobile number (12)");
    expect(onDone).toHaveBeenCalledWith("l1");
  });

  it("refuses a file with no number column", async () => {
    render(<CallUploadDrawer lists={[] as CallList[]} onClose={() => {}} onDone={() => {}} options={options} />);
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file("Client Name,Offer\nZzq Ravi,Diwali\n")] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/mobile number/));
    expect(mocks.uploadCallList).not.toHaveBeenCalled();
  });
});
