// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SECTION_CONTROLS, builtinAccessContext, type UserRole } from "@jewelos/core";
import { TRAINING_LESSONS } from "@jewelos/core/training";
import { FeatureTour } from "./FeatureTour";
import { WelcomeJourney } from "./WelcomeJourney";
import { TrainingPage } from "./TrainingPage";
import { tourSeen, welcomeSeen } from "./journeySeen";
import { VIDEO_SECONDS, videoCaptions, videoPicture, videoSource } from "./videoFiles";

const access = (role: UserRole) => builtinAccessContext({ id: "person-1", user_role: role });
const play = vi.fn(() => Promise.resolve());

beforeEach(() => { window.localStorage.clear(); play.mockClear(); Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play }); });
afterEach(cleanup);

const page = (role: UserRole, search = "", navigate = vi.fn()) => {
  const props = { access: access(role), controls: DEFAULT_SECTION_CONTROLS, navigate, onShowTour: vi.fn() };
  const view = render(<TrainingPage {...props} search={search} />);
  return { ...props, show: (next: string) => view.rerender(<TrainingPage {...props} search={next} />) };
};

describe("Training Videos", () => {
  it("lists only the lessons of the person's own sections", () => {
    page("crm");
    expect(screen.getByRole("button", { name: /^CRM/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Task Control/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Permissions/ })).toBeNull();
    cleanup();
    page("housekeeping");
    expect(screen.queryByRole("button", { name: /^CRM/ })).toBeNull();
  });

  it("does not play a lesson of a closed section from a link", () => {
    page("staff", "?video=crm");
    expect(screen.getByLabelText("Getting started")).toBeTruthy();
    expect(screen.queryByLabelText("CRM")).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it("opens the lesson pressed and plays it", async () => {
    const view = page("crm");
    await userEvent.click(screen.getByRole("button", { name: /^Calls/ }));
    expect(view.navigate).toHaveBeenCalledWith("/training?video=calls");
    view.show("?video=calls");
    expect(screen.getByLabelText("Calls").getAttribute("src")).toBe(videoSource("calls", "computer"));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("plays the person's lessons one after another with Play all, and only then", async () => {
    const view = page("crm");
    screen.getByLabelText("Getting started").dispatchEvent(new Event("ended"));
    expect(view.navigate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Play all" }));
    screen.getByLabelText("Getting started").dispatchEvent(new Event("ended"));
    await waitFor(() => expect(view.navigate).toHaveBeenLastCalledWith("/training?video=home"));
  });

  it("finds a lesson by a word, and shows the phone's recording when asked", async () => {
    page("crm");
    await userEvent.type(screen.getByLabelText("Search videos"), "password");
    expect(screen.getByRole("button", { name: /^Settings and password/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Calls/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Phone" }));
    expect(screen.getByLabelText("Getting started").getAttribute("src")).toBe(videoSource("start", "phone"));
  });
});

describe("the first-run journey", () => {
  it("explains signing in, and can be skipped for good", async () => {
    const onDone = vi.fn();
    render(<WelcomeJourney onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(welcomeSeen()).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(welcomeSeen()).toBe(true);
  });

  const tour = (role: UserRole) => {
    const props = { access: access(role), controls: DEFAULT_SECTION_CONTROLS, name: "PRIYA SHAH", navigate: vi.fn(), onDone: vi.fn() };
    render(<FeatureTour {...props} />);
    return props;
  };
  const titles = async () => {
    const seen: string[] = [];
    for (;;) {
      seen.push(screen.getByRole("heading").textContent ?? "");
      const next = screen.queryByRole("button", { name: "Next" });
      if (!next) return seen;
      await userEvent.click(next);
    }
  };

  it("shows each role its own main sections, then where help is", async () => {
    tour("crm");
    expect(await titles()).toEqual(["Hello, Priya", "Home", "Tasks", "Attendance", "Calls", "CRM", "Forms Library", "Reports", "You are ready"]);
    cleanup();
    tour("housekeeping");
    expect(await titles()).toEqual(["Hello, Priya", "Home", "Tasks", "Attendance", "Reports", "You are ready"]);
  });

  it("opens a section's video from its step and does not come back", async () => {
    const props = tour("crm");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(tourSeen("person-1")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Watch video" }));
    expect(props.navigate).toHaveBeenCalledWith("/training?video=home");
    expect(props.onDone).toHaveBeenCalled();
    expect(tourSeen("person-1")).toBe(true);
    expect(tourSeen("person-2")).toBe(false);
  });

  it("closes with Escape", async () => {
    const props = tour("staff");
    await userEvent.keyboard("{Escape}");
    expect(props.onDone).toHaveBeenCalled();
  });

  it("counts as seen where nothing can be kept, so it never repeats on every start", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(welcomeSeen()).toBe(true);
    expect(tourSeen("person-1")).toBe(true);
    get.mockRestore();
  });
});

describe("the recordings", () => {
  const file = (url: string) => path.resolve(__dirname, "../../../public" + url);

  it("exist for every lesson, for a phone and a computer, with captions and a picture", () => {
    for (const lesson of TRAINING_LESSONS) for (const [index, shape] of (["phone", "computer"] as const).entries()) {
      for (const url of [videoSource(lesson.id, shape), videoCaptions(lesson.id, shape), videoPicture(lesson.id, shape)]) expect(existsSync(file(url)), url).toBe(true);
      expect(VIDEO_SECONDS[lesson.id][index], lesson.id).toBeGreaterThan(5);
    }
    for (const picture of ["welcome", "sign_in"] as const) for (const shape of ["phone", "computer"] as const) expect(existsSync(file(videoPicture(picture, shape)))).toBe(true);
  });

  it("stay small enough for a phone connection", () => {
    const folder = path.dirname(file(videoSource("start", "phone")));
    for (const name of readdirSync(folder)) expect(statSync(path.join(folder, name)).size, name).toBeLessThan(4 * 1024 * 1024);
  });
});
