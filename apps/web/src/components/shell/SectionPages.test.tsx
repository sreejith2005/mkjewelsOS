// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "@/components/icons";
import { PagesButton, PagesNote, TabSheet } from "./SectionPages";
import { hasPages, PageTitle, SectionPagesContext, type SectionPage, type SectionTab } from "./sectionChrome";
import { useClientPages } from "@/features/customers/useClientPages";

const prefs = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), filters: vi.fn() }));
vi.mock("@/features/customers/api", () => ({ loadCustomerViewPrefs: prefs.load, saveCustomerViewPrefs: prefs.save, loadCustomerListFilters: prefs.filters }));

const NAMES = ["All clients", "Client overview", "Verified data", "Clean up data", "Review duplicates"];
const go = vi.fn();
const pagesOf = (count: number, selected = 0): SectionPage[] => NAMES.slice(0, count).map((label, index) => ({ key: label, label, hint: `About ${label}`, path: `/p/${index}`, Icon: Home, selected: index === selected, badge: label === "Review duplicates" ? 12 : undefined, onSelect: () => go(label) }));
const tab = (count: number, over: Partial<SectionTab> = {}): SectionTab => ({ key: "clients", label: "Client Database", short: "Clients", Icon: Home, selected: true, onSelect: () => go("clients"), pages: pagesOf(count), pagesHint: `Show the ${count} client pages`, ...over });
const narrow = (is: boolean) => { window.matchMedia = ((query: string) => ({ matches: is && query.includes("max-width"), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia; };

beforeEach(() => { narrow(false); window.localStorage.clear(); go.mockClear(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the button of a tab with pages", () => {
  it.each([5, 4, 3])("says how many of the pages the person may open: %i", async (count) => {
    render(<PagesButton tab={tab(count)} />);
    const button = screen.getByRole("button", { name: `Clients, ${count} pages` });
    expect(button.textContent).toBe(`Clients${count} pages`);
    expect([button.getAttribute("aria-haspopup"), button.getAttribute("aria-expanded"), button.title]).toEqual(["menu", "false", `Show the ${count} client pages`]);
    // The dot: work is waiting in a page this person may open.
    expect(Boolean(button.querySelector("[data-waiting]"))).toBe(count === 5);
    await userEvent.click(button);
    expect(screen.getAllByRole("menuitem").map((row) => row.getAttribute("aria-label"))).toEqual(NAMES.slice(0, count).map((name) => name === "Review duplicates" ? "Review duplicates, 12 waiting" : name));
  });

  it("is an ordinary tab with one page", () => {
    expect(hasPages(tab(1))).toBe(false);
    const closed = vi.fn();
    render(<TabSheet label="CRM V1" left onClose={closed} tabs={[tab(1), { ...tab(1), key: "gifts", label: "Gifts", selected: false }]} tone="rose" />);
    fireEvent.click(screen.getByRole("button", { name: "Client Database" }));
    expect(go).toHaveBeenCalledWith("clients");
    expect(closed).toHaveBeenCalledOnce();
  });

  it("works from the keyboard and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<><PagesButton tab={tab(5)} /><button type="button">Gifts</button></>);
    const button = screen.getByRole("button", { name: "Clients, 5 pages" }), at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
    button.focus();
    await user.keyboard("{Enter}"); expect(at()).toBe("All clients");
    await user.keyboard("{ArrowUp}"); expect(at()).toBe("Review duplicates, 12 waiting");
    await user.keyboard("{ArrowDown}{ArrowDown}"); expect(at()).toBe("Client overview");
    await user.keyboard("{End}"); expect(at()).toBe("Review duplicates, 12 waiting");
    await user.keyboard("{Home}"); expect(at()).toBe("All clients");
    await user.keyboard("{Escape}"); expect(screen.queryByRole("menu")).toBeNull(); expect(document.activeElement).toBe(button);
    await user.keyboard("{Enter}"); await user.tab(); expect(screen.queryByRole("menu")).toBeNull();
    // One press and Enter opens the first page.
    button.focus(); await user.keyboard("{Enter}{Enter}");
    expect(go).toHaveBeenCalledWith("All clients"); expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on a press outside and on Back, and does not open by hovering", async () => {
    const user = userEvent.setup();
    render(<><PagesButton tab={tab(5)} /><p>Page</p></>);
    const button = screen.getByRole("button", { name: "Clients, 5 pages" });
    await user.hover(button); expect(screen.queryByRole("menu")).toBeNull();
    await user.click(button); expect(screen.getByRole("menuitem", { name: "All clients" }).getAttribute("aria-current")).toBe("page");
    fireEvent.pointerDown(screen.getByText("Page")); expect(screen.queryByRole("menu")).toBeNull();
    await user.click(button); await waitFor(() => expect((window.history.state as { jewelosLayers?: number[] }).jewelosLayers).toHaveLength(1));
    window.history.back(); await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(go).not.toHaveBeenCalled();
  });
});

describe("on a phone", () => {
  it("opens the pages of a tab from the title as a sheet, and lists them under its name in the menu at the left", async () => {
    narrow(true);
    const told = vi.fn(), clients = tab(5, { onPagesOpen: told });
    render(<SectionPagesContext.Provider value={clients}><PageTitle>All clients</PageTitle></SectionPagesContext.Provider>);
    await userEvent.click(within(screen.getByRole("heading")).getByRole("button", { name: "All clients, 5 pages" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Clients" })).getByRole("button", { name: /^Verified data/ }));
    expect(go).toHaveBeenLastCalledWith("Verified data"); expect(screen.queryByRole("dialog")).toBeNull();
    expect(told).toHaveBeenCalledOnce();
    cleanup();
    render(<TabSheet label="CRM V1" left onClose={vi.fn()} tabs={[clients, { ...tab(1), key: "gifts", label: "Gifts", selected: false }]} tone="rose" />);
    const menu = within(screen.getByRole("dialog", { name: "CRM V1" }));
    expect(menu.getByText("Client Database")).toBeTruthy();
    expect(menu.getAllByRole("button").map((row) => row.textContent)).toEqual(["", ...NAMES.map((name) => `${name}About ${name}${name === "Review duplicates" ? "12" : ""}`), "Gifts"]);
    await userEvent.click(menu.getByRole("button", { name: /^Review duplicates.*12/ }));
    expect(go).toHaveBeenLastCalledWith("Review duplicates");
  });

  it("leaves a title that is not one of the pages alone (a client's profile)", () => {
    render(<SectionPagesContext.Provider value={tab(5)}><PageTitle>Asha Demo</PageTitle></SectionPagesContext.Provider>);
    expect(within(screen.getByRole("heading", { name: "Asha Demo" })).queryByRole("button")).toBeNull();
  });
});

describe("the note that says where the pages went", () => {
  function Probe({ person = "person-1", active = true }: { person?: string; active?: boolean }) {
    const info = useClientPages({ active, canReview: false, path: "/crm", person });
    return info.note ? <button onClick={info.told} type="button">Note</button> : <p>No note</p>;
  }
  it("is shown until seen, and then not on this device or another", async () => {
    prefs.load.mockResolvedValue({ hidden: ["family"], timeline_sort: "latest" }); prefs.save.mockResolvedValue({});
    render(<Probe />);
    fireEvent.click(await screen.findByRole("button", { name: "Note" }));
    expect(screen.getByText("No note")).toBeTruthy();
    // What the person had already chosen stays.
    await waitFor(() => expect(prefs.save).toHaveBeenCalledWith({ hidden: ["family", "client_pages_note"], timeline_sort: "latest" }));
    cleanup(); prefs.load.mockClear(); render(<Probe />);
    await Promise.resolve(); expect(prefs.load).not.toHaveBeenCalled();
    // Another device: nothing kept there, but the account knows.
    cleanup(); window.localStorage.clear(); prefs.load.mockResolvedValue({ hidden: ["client_pages_note"] }); render(<Probe />);
    await waitFor(() => expect(window.localStorage.length).toBe(1)); expect(screen.getByText("No note")).toBeTruthy();
  });
  it("says nothing when it cannot be read, and asks nothing outside CRM V1", async () => {
    prefs.load.mockRejectedValue(new Error("offline")); render(<Probe />);
    await waitFor(() => expect(prefs.load).toHaveBeenCalled()); expect(screen.getByText("No note")).toBeTruthy();
    cleanup(); prefs.load.mockClear(); render(<Probe active={false} person="person-2" />);
    await Promise.resolve(); expect(prefs.load).not.toHaveBeenCalled();
  });
  it("steps aside while something is being typed or a dialog is open", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, right: 110, top: 10, bottom: 50, width: 100, height: 40, x: 10, y: 10, toJSON: () => ({}) });
    const view = render(<><button data-pages-button="" type="button">Clients</button><input aria-label="Name" /><PagesNote onSeen={vi.fn()} text="Client pages are here now." /></>);
    expect(screen.getByText("Client pages are here now.")).toBeTruthy();
    fireEvent.focusIn(screen.getByLabelText("Name")); screen.getByLabelText("Name").focus();
    await waitFor(() => expect(screen.queryByText("Client pages are here now.")).toBeNull());
    screen.getByLabelText("Name").blur(); await waitFor(() => expect(screen.getByText("Client pages are here now.")).toBeTruthy());
    view.rerender(<><button data-pages-button="" type="button">Clients</button><div role="dialog" /><PagesNote onSeen={vi.fn()} text="Client pages are here now." /></>);
    await waitFor(() => expect(screen.queryByText("Client pages are here now.")).toBeNull());
    vi.restoreAllMocks();
  });
});
