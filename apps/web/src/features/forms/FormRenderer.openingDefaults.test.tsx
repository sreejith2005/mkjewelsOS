// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FormTemplateDefinition } from "@jewelos/core";
import { FormRenderer, type DynamicOptions } from "./FormRenderer";

vi.mock("@/auth/AuthContext", () => ({
  useOptionalAuth: () => ({
    profile: { branch_id: "andheri-id" },
    branch: { id: "andheri-id", code: "AND", name: "Andheri" },
  }),
}));

const definition: FormTemplateDefinition = {
  name: "Store visit",
  fields: [
    { key: "visit", label: "Visit date and time", type: "datetime", sortOrder: 0, required: true, validation: { prefill: "current_datetime" } },
    { key: "site", label: "Visit branch", type: "select", sortOrder: 1, required: true,
      optionSource: { kind: "master", masterType: "store_list" }, validation: { prefill: "profile_branch" } },
    { key: "next", label: "Next appointment", type: "datetime", sortOrder: 2 },
  ],
};

const dynamicOptions: DynamicOptions = {
  users: [], branches: [], departments: [],
  masters: [
    { masterType: "store_list", value: "AND", label: "Andheri showroom" },
    { masterType: "store_list", value: "Bandra", label: "Bandra showroom" },
  ],
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("opens with editable current India time and the stored master value for the employee's branch", async () => {
  vi.setSystemTime(new Date("2026-12-16T18:37:00Z"));
  const submit = vi.fn(async () => {});
  const { rerender } = render(<FormRenderer definition={definition} dynamicOptions={dynamicOptions} onSubmit={submit} />);
  const time = screen.getByLabelText(/Visit date and time/);
  const branch = screen.getByLabelText(/Visit branch/);
  expect((time as HTMLInputElement).value).toBe("2026-12-17T00:07");
  expect((branch as HTMLSelectElement).value).toBe("AND");
  expect((screen.getByLabelText("Next appointment") as HTMLInputElement).value).toBe("");
  fireEvent.change(time, { target: { value: "2026-12-16T21:13" } });
  fireEvent.change(branch, { target: { value: "Bandra" } });
  vi.setSystemTime(new Date("2026-12-17T04:00:00Z"));
  rerender(<FormRenderer definition={definition} dynamicOptions={{ ...dynamicOptions }} onSubmit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ visit: "2026-12-16T21:13", site: "Bandra" }));
});

it("keeps supplied answers, including a cleared value, and leaves an unmatched branch blank", () => {
  render(<FormRenderer definition={definition} dynamicOptions={{ ...dynamicOptions, masters: dynamicOptions.masters.slice(1) }}
    initialAnswers={{ visit: "" }} />);
  expect((screen.getByLabelText(/Visit date and time/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/Visit branch/) as HTMLInputElement).value).toBe("");
});
