// @vitest-environment jsdom
import { StrictMode, useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { canStepBack, entryState, pushPage, resetBackStackForTests, useBackLayer, useBackTab } from "./backStack";

function Layer({ name, onClose }: Readonly<{ name: string; onClose: () => void }>) {
  useBackLayer(onClose);
  return <div role="dialog">{name}<button onClick={onClose} type="button">Close {name}</button></div>;
}

function Page() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  const [swap, setSwap] = useState(false);
  return (
    <div>
      <button onClick={() => setOuter(true)} type="button">Open outer</button>
      {outer ? <Layer name="outer" onClose={() => setOuter(false)} /> : null}
      {outer ? <button onClick={() => setInner(true)} type="button">Open inner</button> : null}
      {inner ? <Layer name="inner" onClose={() => setInner(false)} /> : null}
      {outer ? <button onClick={() => { setOuter(false); setSwap(true); }} type="button">Swap</button> : null}
      {swap ? <Layer name="swapped" onClose={() => setSwap(false)} /> : null}
      {outer ? <button onClick={() => pushPage("/elsewhere")} type="button">Leave</button> : null}
    </div>
  );
}

const back = async () => { await act(async () => { window.history.back(); await new Promise((resolve) => setTimeout(resolve, 20)); }); };
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); }); };
const idx = () => entryState().jewelosIdx ?? 0;

beforeEach(() => {
  window.history.replaceState(null, "", "/start");
  resetBackStackForTests();
});
afterEach(cleanup);

it("Back closes a popup and nothing else", async () => {
  render(<Page />);
  const start = idx();
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  expect(idx()).toBe(start + 1);
  await back();
  expect(screen.queryByText("outer")).toBeNull();
  expect(idx()).toBe(start);
  expect(window.location.pathname).toBe("/start");
});

it("closing a popup with its own button takes its step out of the history", async () => {
  render(<Page />);
  const start = idx();
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  fireEvent.click(screen.getByText("Close outer"));
  await settle();
  expect(idx()).toBe(start);
  expect(entryState().jewelosLayers ?? []).toEqual([]);
});

it("Back closes popups one at a time, newest first", async () => {
  render(<Page />);
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  fireEvent.click(screen.getByText("Open inner"));
  await settle();
  await back();
  expect(screen.queryByText("inner")).toBeNull();
  expect(screen.getByText("outer")).toBeTruthy();
  await back();
  expect(screen.queryByText("outer")).toBeNull();
});

it("one popup replacing another keeps a single step", async () => {
  render(<Page />);
  const start = idx();
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  fireEvent.click(screen.getByText("Swap"));
  await settle();
  await settle();
  expect(screen.getByText("swapped")).toBeTruthy();
  expect(idx()).toBe(start + 1);
  await back();
  expect(screen.queryByText("swapped")).toBeNull();
  expect(idx()).toBe(start);
});

it("a page opened from inside a popup takes the popup's place", async () => {
  render(<Page />);
  const start = idx();
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  fireEvent.click(screen.getByText("Leave"));
  expect(window.location.pathname).toBe("/elsewhere");
  expect(idx()).toBe(start + 1);
  expect(entryState().jewelosLayers).toBeUndefined();
});

it("React's development double run does not close or duplicate a popup", async () => {
  render(<StrictMode><Page /></StrictMode>);
  const start = idx();
  fireEvent.click(screen.getByText("Open outer"));
  await settle();
  expect(screen.getByText("outer")).toBeTruthy();
  expect(idx()).toBe(start + 1);
  await back();
  expect(screen.queryByText("outer")).toBeNull();
  expect(idx()).toBe(start);
});

function Tabs({ group = "demo" }: Readonly<{ group?: string }>) {
  const views = ["one", "two", "three"] as const;
  const [view, setView] = useState<(typeof views)[number]>("one");
  const select = useBackTab(group, view, setView, views);
  return <div>{views.map((item) => <button aria-pressed={item === view} key={item} onClick={() => select(item)} type="button">{item}</button>)}</div>;
}

it("Back shows the previous tab, then leaves", async () => {
  render(<Tabs />);
  const start = idx();
  fireEvent.click(screen.getByText("two"));
  fireEvent.click(screen.getByText("three"));
  await settle();
  expect(idx()).toBe(start + 2);
  await back();
  expect(screen.getByText("two").getAttribute("aria-pressed")).toBe("true");
  await back();
  expect(screen.getByText("one").getAttribute("aria-pressed")).toBe("true");
});

it("coming back to a page shows the tab it was left on", async () => {
  const first = render(<Tabs />);
  fireEvent.click(screen.getByText("three"));
  await settle();
  first.unmount();
  render(<Tabs />);
  expect(screen.getByText("three").getAttribute("aria-pressed")).toBe("true");
});

it("knows whether Back stays inside the app", () => {
  window.history.replaceState(null, "", "/first");
  expect(canStepBack()).toBe(false);
  pushPage("/second");
  expect(canStepBack()).toBe(true);
});

function AddressedPopup() {
  const [open, setOpen] = useState(() => window.location.search === "?form=1");
  return (
    <div>
      <button onClick={() => { pushPage("/forms?form=1"); setOpen(true); }} type="button">Open form</button>
      {open ? <Layer name="form" onClose={() => { pushPage("/forms"); setOpen(false); }} /> : null}
    </div>
  );
}

it("a popup that changes the address when it closes does not trap Back", async () => {
  window.history.replaceState(null, "", "/forms");
  render(<AddressedPopup />);
  const start = idx();
  fireEvent.click(screen.getByText("Open form"));
  await settle();
  await back();
  expect(screen.queryByText("form")).toBeNull();
  expect(window.location.pathname + window.location.search).toBe("/forms");
  expect(idx()).toBe(start + 1);
  await back();
  expect(idx()).toBe(start);
});

it("a popup shown together with the one it sits in closes first", async () => {
  function Outer({ children, onClose }: Readonly<{ children: ReactNode; onClose: () => void }>) {
    useBackLayer(onClose);
    return <div role="dialog">outer{children}</div>;
  }
  function Nested() {
    const [outer, setOuter] = useState(true);
    const [inner, setInner] = useState(true);
    return outer ? <Outer onClose={() => setOuter(false)}>{inner ? <Layer name="inner" onClose={() => setInner(false)} /> : null}</Outer> : null;
  }
  render(<Nested />);
  await settle();
  await back();
  expect(screen.queryByText("inner")).toBeNull();
  expect(screen.getByText("outer", { exact: false })).toBeTruthy();
});

it("a tab chosen in a sheet that closes on the same tap is recorded on the page", async () => {
  function MoreSheet() {
    const views = ["one", "two", "three"] as const;
    const [view, setView] = useState<(typeof views)[number]>("one");
    const [sheet, setSheet] = useState(false);
    const select = useBackTab("more", view, setView, views);
    return (
      <div>
        <p>shown:{view}</p>
        <button onClick={() => setSheet(true)} type="button">More</button>
        {sheet ? <Layer name="sheet" onClose={() => setSheet(false)} /> : null}
        {sheet ? <button onClick={() => { select("three"); setSheet(false); }} type="button">Pick three</button> : null}
      </div>
    );
  }
  render(<MoreSheet />);
  const start = idx();
  fireEvent.click(screen.getByText("More"));
  await settle();
  fireEvent.click(screen.getByText("Pick three"));
  await settle();
  await settle();
  expect(screen.getByText("shown:three")).toBeTruthy();
  expect(idx()).toBe(start + 1);
  expect(entryState().jewelosLayers ?? []).toEqual([]);
  await back();
  expect(screen.getByText("shown:one")).toBeTruthy();
});
