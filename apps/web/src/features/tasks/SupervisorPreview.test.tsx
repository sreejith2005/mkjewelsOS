// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ previewSupervisors: vi.fn() }));
vi.mock("@jewelos/data/users/processCoordinators", () => api);

import { SupervisorPreview } from "./SupervisorPreview";

const row = (id: string, coordinator: string, origin = "department") => ({ doer_id: id, doer_name: id, gap_reason: null, coordinators: [{ id: coordinator, name: coordinator, origin, on_behalf_of_name: null }] });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("asks again when separate tasks become one shared task, where a coordinator among the doers changes who follows it up", async () => {
  api.previewSupervisors.mockImplementation((_ids: string[], _recurring: boolean, shared: boolean) => Promise.resolve([row("Coordinator One", "Coordinator Two", "backup"), row("Seller", shared ? "Coordinator Two" : "Coordinator One", shared ? "backup" : "department")]));
  const { rerender } = render(<SupervisorPreview doerIds={["b", "a"]} />);
  expect(await screen.findByText("Seller: Coordinator One")).toBeTruthy();
  expect(screen.getByText("Coordinator One: Coordinator Two (backup)")).toBeTruthy();
  expect(api.previewSupervisors).toHaveBeenLastCalledWith(["a", "b"], false, false, expect.any(AbortSignal));
  rerender(<SupervisorPreview doerIds={["b", "a"]} shared />);
  await waitFor(() => expect(screen.getByText("Seller: Coordinator Two (backup)")).toBeTruthy());
  expect(api.previewSupervisors).toHaveBeenLastCalledWith(["a", "b"], false, true, expect.any(AbortSignal));
});
