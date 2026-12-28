// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc }) }));
import { setReleaseAudience } from "@/lib/release";
import { UpdateGate } from "./UpdateGate";

const page = (file: string) => `<!doctype html><script type="module" crossorigin src="/assets/${file}.js"></script>`;
let live = "index-old";
/** /release.json, when the site carries two versions; otherwise every address answers with the page. */
let two: unknown = null;
const answer = (url?: unknown) => Promise.resolve(two && String(url).startsWith("/release.json") ? new Response(JSON.stringify(two), { headers: { "content-type": "application/json" } }) : new Response(page(live)));
const get = vi.fn(answer);
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", get); live = "index-old"; window.history.replaceState(null, "", "/tasks");
  const script = document.createElement("script"); script.type = "module"; script.setAttribute("src", "/assets/index-old.js"); document.head.append(script);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); get.mockClear(); document.head.innerHTML = ""; two = null; rpc.mockReset(); act(() => setReleaseAudience(null)); window.localStorage.clear(); window.sessionStorage.clear(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("says nothing while the page runs the live version", async () => {
  render(<UpdateGate />);
  await wait(6 * 60_000);
  expect(get).toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("closes the app behind the update when a newer version is live, with no way past it", async () => {
  const update = vi.fn();
  render(<><main>Tasks</main><UpdateGate update={update} /></>);
  live = "index-new";
  await wait(6 * 60_000);
  expect(screen.getByRole("alertdialog", { name: "Update JewelOS" })).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect((document.querySelector("main") as HTMLElement).inert).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  expect(update).toHaveBeenCalledTimes(1);
});

it("asks at once on return to the app", async () => {
  render(<UpdateGate />);
  live = "index-new";
  await wait(61_000);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await wait(10);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

it("waits while someone is writing, until they leave the page or stop", async () => {
  render(<><input aria-label="Note" /><UpdateGate /></>);
  live = "index-new";
  await wait(4 * 60_000);
  fireEvent.input(screen.getByLabelText("Note"), { target: { value: "Half" } });
  await wait(2 * 60_000);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  window.history.replaceState(null, "", "/crm");
  await wait(6_000);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

it("does not wait for a form that was sent or closed, nor for a search", async () => {
  const view = render(<><input aria-label="Password" /><input aria-label="Search" type="search" /><UpdateGate /></>);
  live = "index-new";
  await wait(4 * 60_000);
  fireEvent.input(screen.getByLabelText("Password"), { target: { value: "secret" } });
  view.rerender(<><b /><input aria-label="Search" type="search" /><UpdateGate /></>);
  fireEvent.input(screen.getByLabelText("Search"), { target: { value: "asha" } });
  await wait(90_000);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

it("lets people work when the check cannot be read", async () => {
  get.mockRejectedValue(new Error("offline"));
  render(<UpdateGate />);
  await wait(20 * 60_000);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  get.mockImplementation(answer);
});

const build = (id: string, name: string, at: string) => ({ id, at, entry: `/assets/index-${name}.js`, css: [] });
const staged = { builds: [build("old", "old", "2026-12-26T10:00:00Z"), build("new", "new", "2026-12-26T14:00:00Z")], default: "old" };

it("asks nobody but a Super Admin for a version that is not published", async () => {
  two = staged; rpc.mockResolvedValue({ data: "old", error: null });
  act(() => setReleaseAudience("everyone"));
  const update = vi.fn(); render(<UpdateGate update={update} />);
  await wait(20 * 60_000);
  expect(update).not.toHaveBeenCalled(); expect(screen.queryByRole("alertdialog")).toBeNull();
});
it("a Super Admin who just opened JewelOS moves to the new version by itself, once", async () => {
  two = staged; rpc.mockResolvedValue({ data: "old", error: null });
  act(() => setReleaseAudience("super_admin"));
  const update = vi.fn(); const view = render(<UpdateGate update={update} />);
  await wait(10);
  expect(update).toHaveBeenCalledTimes(1); expect(window.localStorage.getItem("jewelos-release")).toBe("new");
  view.unmount(); update.mockClear(); render(<UpdateGate update={update} />);
  await wait(10);
  expect(update).not.toHaveBeenCalled(); expect(screen.getByRole("alertdialog")).toBeTruthy();
});
it("everyone is asked once it is published", async () => {
  two = staged; rpc.mockResolvedValue({ data: "old", error: null });
  act(() => setReleaseAudience("everyone")); render(<UpdateGate update={vi.fn()} />);
  await wait(4 * 60_000);
  rpc.mockResolvedValue({ data: "new", error: null });
  await wait(6 * 60_000);
  expect(screen.getByRole("alertdialog", { name: "Update JewelOS" })).toBeTruthy(); expect(window.localStorage.getItem("jewelos-release")).toBe("new");
});
it("changes nothing when what is published cannot be read, or the browser keeps nothing", async () => {
  two = staged; rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "busy" } });
  act(() => setReleaseAudience("super_admin")); const update = vi.fn(); render(<UpdateGate update={update} />);
  await wait(7 * 60_000);
  rpc.mockResolvedValue({ data: "old", error: null });
  const keep = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  await wait(7 * 60_000);
  expect(update).not.toHaveBeenCalled(); expect(screen.queryByRole("alertdialog")).toBeNull();
  keep.mockRestore();
});
