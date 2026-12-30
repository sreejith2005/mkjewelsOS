// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ManagersPicker } from "./ManagersPicker";
import { WeekOffPicker } from "./WeekOffPicker";
afterEach(cleanup);

function Week({ start }: { start: string[] }) { const [value, setValue] = useState(start); return <><WeekOffPicker onChange={setValue} value={value} /><output>{value.join("|")}</output></>; }
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const answer = () => document.querySelector("output")?.textContent;

it("takes several days, and chosen weeks of the month", () => {
  render(<Week start={["Sunday"]} />);
  press("saturday"); press("1st saturday"); press("3rd saturday");
  expect(answer()).toBe("saturday:1,3|sunday");
  expect(screen.getByText("Off: 1st and 3rd Saturday, Sunday")).toBeTruthy();
  fireEvent.click(within(screen.getByRole("group", { name: "Which weeks: saturday" })).getByRole("button", { name: "Every week" }));
  expect(answer()).toBe("saturday|sunday");
  press("sunday"); press("saturday");
  expect(answer()).toBe("");
});

function Managers() { const [value, setValue] = useState<string[]>([]); return <><ManagersPicker onChange={setValue} people={[{ id: "a", employee_name: "Asha" }, { id: "b", employee_name: "Bina" }]} value={value} /><output>{value.join("|")}</output></>; }
it("takes more than one person to report to, the first being the main one", () => {
  render(<Managers />);
  const select = screen.getByRole("combobox", { name: "Reports to" });
  fireEvent.change(select, { target: { value: "a" } }); fireEvent.change(select, { target: { value: "b" } });
  expect(answer()).toBe("a|b");
  press("Make main");
  expect(answer()).toBe("b|a");
  press("Remove Bina");
  expect(answer()).toBe("a");
});
