// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mounts = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/pages/AskKiaraPage", async () => {
  const { useEffect } = await import("react");
  return {
    AskKiaraPage: ({ onClose, variant }: { onClose?: () => void; variant?: string }) => {
      useEffect(() => { mounts.count += 1; }, []);
      return <div><h2 id="kiara-widget-title">Ask Kiara</h2><p>Chat body {variant}</p><textarea aria-label="Message" /><button onClick={onClose} type="button">Close Kiara</button></div>;
    },
  };
});

const { KiaraWidget } = await import("./KiaraWidget");

afterEach(() => { cleanup(); mounts.count = 0; });

describe("Ask Kiara chat button", () => {
  it("loads the chat only when opened and keeps it while closed", async () => {
    render(<KiaraWidget onNavigate={vi.fn()} />);
    expect(screen.queryByText(/Chat body/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask Kiara" }));
    expect(await screen.findByText("Chat body widget")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Ask Kiara" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close Kiara" })[0]!);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask Kiara" }));
    expect(screen.getByText("Chat body widget")).toBeTruthy();
    expect(mounts.count).toBe(1);
  });

  it("shows waiting questions on the button", () => {
    render(<KiaraWidget badge={3} onNavigate={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Ask Kiara, 3 questions waiting for you" }).textContent).toContain("3");
  });
  it("places the panel above the button on a computer and full screen on a phone", async () => {
    render(<KiaraWidget onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask Kiara" }));
    const panel = await screen.findByRole("dialog", { name: "Ask Kiara" });
    const classes = panel.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["max-md:inset-0", "md:bottom-28", "md:right-8", "md:w-[25rem]"]));
    expect(classes).not.toContain("md:inset-auto");
    cleanup();
    render(<KiaraWidget onNavigate={vi.fn()} raised />);
    fireEvent.click(screen.getByRole("button", { name: "Ask Kiara" }));
    expect((await screen.findByRole("dialog", { name: "Ask Kiara" })).className).toContain("md:bottom-48");
  });
});
