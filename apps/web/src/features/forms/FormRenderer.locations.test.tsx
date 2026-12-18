// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FormFieldDefinition, FormLocation } from "@jewelos/core";
import { FormRenderer } from "./FormRenderer";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@jewelos/data/forms/api", () => ({ listFormLocations: mocks.list }));
afterEach(() => { cleanup(); mocks.list.mockReset(); });

const question = (key: string, label: string, sortOrder: number, location: FormLocation): FormFieldDefinition =>
  ({ key, label, sortOrder, type: "text", validation: { location } });
const definition = { name: "Visit location", fields: [
  question("country", "Country", 0, { kind: "country" }),
  question("state", "State", 1, { kind: "state", parentKey: "country" }),
  question("city", "City", 2, { kind: "city", parentKey: "state" }),
] };

it("saves the selected label instead of the search text and clears children when the parent changes", async () => {
  mocks.list.mockImplementation(async (kind, scope, query) => {
    if (kind === "city") return query === "bangalore" ? ["Bengaluru"] : [];
    if (kind === "state") return scope.country === "India" ? ["Karnataka"] : [];
    return ["India", "Canada"];
  });
  const submit = vi.fn(async () => {});
  render(<FormRenderer definition={definition} onSubmit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: /Country Choose/ }));
  fireEvent.click(await screen.findByRole("button", { name: "India" }));
  fireEvent.click(screen.getByRole("button", { name: /State Choose/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Karnataka" }));
  fireEvent.click(screen.getByRole("button", { name: /City Choose/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search city" }), { target: { value: "bangalore" } });
  fireEvent.click(await screen.findByRole("button", { name: "Bengaluru" }));
  expect(mocks.list).toHaveBeenCalledWith("city", { country: "India", state: "Karnataka" }, "bangalore");
  fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
  expect(submit).toHaveBeenCalledWith({ country: "India", state: "Karnataka", city: "Bengaluru" });
  cleanup();
  render(<FormRenderer definition={definition} initialAnswers={{ country: "India", state: "Karnataka", city: "Bengaluru" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Country India" }));
  fireEvent.click(await screen.findByRole("button", { name: "Canada" }));
  expect(screen.queryByRole("button", { name: "City Bengaluru" })).toBeNull();
  expect((screen.getByRole("button", { name: "Choose a state or province first" }) as HTMLButtonElement).disabled).toBe(true);
});

it("ignores results from a superseded search", async () => {
  let resolveOld: (labels: string[]) => void = () => {};
  const old = new Promise<string[]>(resolve => { resolveOld = resolve; });
  mocks.list.mockImplementation((kind, _scope, query) => kind === "city" && query === "old" ? old : Promise.resolve(query === "new" ? ["Bengaluru"] : []));
  render(<FormRenderer definition={definition} initialAnswers={{ country: "India", state: "Karnataka" }} />);
  fireEvent.click(screen.getByRole("button", { name: /City Choose/ }));
  const input = screen.getByRole("textbox", { name: "Search city" });
  fireEvent.change(input, { target: { value: "old" } });
  await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledWith("city", { country: "India", state: "Karnataka" }, "old"));
  fireEvent.change(input, { target: { value: "new" } });
  await screen.findByRole("button", { name: "Bengaluru" });
  resolveOld(["Stale place"]);
  await old;
  expect(screen.queryByRole("button", { name: "Stale place" })).toBeNull();
});
