// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InfoNote } from "./InfoNote";

afterEach(cleanup);

it("keeps the explanation out of sight until asked, and hides it again", () => {
  render(<InfoNote label="Leads" text="People added in this period." />);
  const button = screen.getByRole("button", { name: "About Leads" });
  expect(screen.queryByText("People added in this period.")).toBeNull();
  fireEvent.click(button);
  expect(screen.getByText("People added in this period.").id).toBe(button.getAttribute("aria-controls"));
  fireEvent.click(button);
  expect(screen.queryByText("People added in this period.")).toBeNull();
});
