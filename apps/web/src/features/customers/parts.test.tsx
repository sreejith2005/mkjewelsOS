// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SegmentTags, splitTags } from "./parts";

afterEach(cleanup);

it("shows a lead marked a buyer elsewhere as a probable buyer in the Type column", () => {
  render(<SegmentTags keys={["marked_buyer", "tier:GOLD"]} segment="lead" />);
  expect(screen.getByText("Probable buyer")).toBeTruthy();
  expect(screen.queryByText("Lead")).toBeNull();
  expect(screen.getByText("Gold")).toBeTruthy();
});

it("keeps clients and plain leads as they are", () => {
  render(<><SegmentTags keys={[]} segment="buyer" /><SegmentTags keys={[]} segment="lead" /></>);
  expect(screen.getByText("Client")).toBeTruthy();
  expect(screen.getByText("Lead")).toBeTruthy();
});

it("does not repeat Marked buyer elsewhere beside a probable buyer, and keeps it on a client", () => {
  expect(splitTags(["marked_buyer", "referred"], "lead").other.map((tag) => tag.key)).toEqual(["referred"]);
  expect(splitTags(["marked_buyer"], "buyer").other.map((tag) => tag.key)).toEqual(["marked_buyer"]);
});
