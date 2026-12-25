// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const photos = vi.hoisted(() => ({ loadProfilePhotos: vi.fn(), saveProfilePhoto: vi.fn(), loadFullPhoto: vi.fn() }));
vi.mock("@jewelos/data/profile/photos", () => photos);
import { PersonAvatar } from "./PersonAvatar";
import { PhotoHost } from "./PhotoHost";
import { ProfilePhotoButtons } from "./ProfilePhotoButtons";
import { clearPhotos } from "./photoStore";
afterEach(() => { cleanup(); clearPhotos(); vi.resetAllMocks(); });

it("opens a photo in full for a Super Admin, without opening the row it is in", async () => {
  photos.loadProfilePhotos.mockResolvedValue({ a: "data:small" }); photos.loadFullPhoto.mockResolvedValue("data:full");
  const row = vi.fn();
  render(<><PhotoHost canView /><div onClick={row}><PersonAvatar id="a" name="Asha Demo" viewable /><PersonAvatar id="b" name="Bina Demo" viewable /></div></>);
  fireEvent.click(await screen.findByRole("button", { name: "Open photo of Asha Demo" }));
  await screen.findByRole("dialog", { name: "Photo of Asha Demo" });
  await waitFor(() => expect(screen.getByAltText("Asha Demo").getAttribute("src")).toBe("data:full"));
  expect(row).not.toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Open photo of Bina Demo" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("offers it to nobody else", async () => {
  photos.loadProfilePhotos.mockResolvedValue({ a: "data:small" });
  const { container } = render(<><PhotoHost canView={false} /><PersonAvatar id="a" name="Asha Demo" viewable /></>);
  await waitFor(() => expect(container.querySelector("img")).toBeTruthy());
  expect(screen.queryByRole("button")).toBeNull(); expect(photos.loadFullPhoto).not.toHaveBeenCalled();
});

it("asks how much of a chosen photo to keep before anything is saved, also after its menu has closed", async () => {
  photos.loadProfilePhotos.mockResolvedValue({});
  HTMLImageElement.prototype.decode = () => new Promise(() => undefined);
  URL.createObjectURL = vi.fn(() => "blob:photo"); URL.revokeObjectURL = vi.fn();
  const view = render(<><PhotoHost canView={false} /><ProfilePhotoButtons profileId="a" /></>);
  fireEvent.change(screen.getByLabelText("Choose your photo"), { target: { files: [new File(["x"], "me.jpg", { type: "image/jpeg" })] } });
  await screen.findByRole("dialog", { name: "Set profile photo" });
  view.rerender(<PhotoHost canView={false} />);
  expect(screen.getByRole("button", { name: "Save photo" })).toBeTruthy(); expect(photos.saveProfilePhoto).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
