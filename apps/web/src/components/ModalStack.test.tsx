// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Modal } from "./ui";

afterEach(cleanup);

it("closes only the dialog on top when Escape is pressed", () => {
  const outer = vi.fn();
  const inner = vi.fn();
  render(<Modal onClose={outer} title="Leave management"><Modal onClose={inner} title="Delete leave requests">Confirm</Modal></Modal>);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(inner).toHaveBeenCalledTimes(1);
  expect(outer).not.toHaveBeenCalled();
});

it("Back (browser, phone) closes only the dialog on top, one press at a time", async () => {
  const { act } = await import("@testing-library/react");
  const { useState } = await import("react");
  function Stack() {
    const [outer, setOuter] = useState(true);
    const [inner, setInner] = useState(true);
    return outer ? <Modal onClose={() => setOuter(false)} title="Outer">{inner ? <Modal onClose={() => setInner(false)} title="Inner">Confirm</Modal> : null}</Modal> : null;
  }
  const view = render(<Stack />);
  const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await tick();
  await act(async () => { window.history.back(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(view.queryByText("Inner")).toBeNull();
  expect(view.getByText("Outer")).toBeTruthy();
  await act(async () => { window.history.back(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(view.queryByText("Outer")).toBeNull();
});
