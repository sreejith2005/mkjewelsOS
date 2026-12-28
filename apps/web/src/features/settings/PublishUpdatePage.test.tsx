// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadWebReleaseStatus: vi.fn(), publishWebRelease: vi.fn() }));
const release = vi.hoisted(() => ({ readReleases: vi.fn(), isRunning: vi.fn(), chooseBuild: vi.fn(() => true) }));
vi.mock("@jewelos/data/settings/webRelease", () => api);
vi.mock("@/lib/release", async (original) => ({ ...await original<typeof import("@/lib/release")>(), ...release }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: vi.fn() }));
import { PublishUpdatePage } from "./PublishUpdatePage";

const build = (id: string, at: string) => ({ id, at, entry: `/assets/${id}.js`, css: [] });
const old = build("aaaaaaa1", "2026-12-26T10:00:00Z"); const next = build("bbbbbbb2", "2026-12-26T14:00:00Z");
beforeEach(() => { vi.spyOn(window, "confirm").mockReturnValue(true); api.loadWebReleaseStatus.mockResolvedValue({ buildId: old.id, publishedAt: old.at, publishedBy: "Zzq Boss" }); api.publishWebRelease.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("publishes the version the Super Admin is using, over the one they saw", async () => {
  release.readReleases.mockResolvedValueOnce({ everyone: old, newest: next, published: old.id }).mockResolvedValue({ everyone: next, newest: next, published: next.id });
  release.isRunning.mockReturnValue(true);
  render(<PublishUpdatePage onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: "Publish for everyone" }));
  await waitFor(() => expect(api.publishWebRelease).toHaveBeenCalledWith(next.id, old.id));
  expect(await screen.findByText(/^Published\. Everyone is asked/)).toBeTruthy(); expect((screen.getByRole("button", { name: "Publish for everyone" }) as HTMLButtonElement).disabled).toBe(true);
});
it("keeps the button in sight, switched off, while no version waits", async () => {
  release.readReleases.mockResolvedValue({ everyone: next, newest: next, published: null }); release.isRunning.mockReturnValue(true);
  render(<PublishUpdatePage onBack={() => undefined} />);
  const button = await screen.findByRole("button", { name: "Publish for everyone" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true); fireEvent.click(button); expect(api.publishWebRelease).not.toHaveBeenCalled();
  expect(screen.getByText(/The next one waits here until you publish it/)).toBeTruthy();
});
it("a version not opened yet is opened first, not published", async () => {
  release.readReleases.mockResolvedValue({ everyone: old, newest: next, published: old.id }); release.isRunning.mockReturnValue(false);
  const reload = vi.fn(); render(<PublishUpdatePage onBack={() => undefined} reload={reload} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open the new version" }));
  expect(release.chooseBuild).toHaveBeenCalledWith(next); expect(reload).toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Publish for everyone" })).toBeNull();
});
it("says when another Super Admin was first, and when there is one version only", async () => {
  release.readReleases.mockResolvedValue({ everyone: old, newest: next, published: old.id }); release.isRunning.mockReturnValue(true);
  api.publishWebRelease.mockRejectedValue({ code: "PT409", message: "x" });
  render(<PublishUpdatePage onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: "Publish for everyone" }));
  expect(await screen.findByText(/Another Super Admin published/)).toBeTruthy();
  cleanup(); release.readReleases.mockResolvedValue(null); render(<PublishUpdatePage onBack={() => undefined} />);
  expect(await screen.findByText(/one version/)).toBeTruthy();
});
