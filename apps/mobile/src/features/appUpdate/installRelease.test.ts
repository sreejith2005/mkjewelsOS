import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadAndInstallRelease, updatesItself } from "./installRelease";
import type { ReleaseManifest } from "./releaseManifest";

const { download, openInstaller, native } = vi.hoisted(() => ({
  native: vi.fn<() => boolean>(),
  download: vi.fn<() => Promise<{ status: number; uri: string }>>(),
  openInstaller: vi.fn<(uri: string) => Promise<void>>(),
}));

const apk = "file:///cache/JewelOS-29.apk";
const contentUri = "content://com.jewelos.mobile.FileSystemFileProvider/cached_expo_files/JewelOS-29.apk";

vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({ openInstaller, updatesItself: native }) }));
vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  createDownloadResumable: () => ({ downloadAsync: download }),
  readDirectoryAsync: async () => [],
  getInfoAsync: async () => ({ exists: true, size: 42 }),
  getContentUriAsync: async () => contentUri,
}));

const release: ReleaseManifest = {
  versionCode: 29,
  versionName: "1.0.28",
  requiredVersionCode: 29,
  apkUrl: "https://github.com/sreejith2005/mkjewelsOS/releases/download/mobile-v1.0.28/JewelOS.apk",
  sizeBytes: 42,
  notes: "",
  publishedAt: null,
};

describe("the Google Play build", () => {
  it("never offers its own update; the company's APK does", () => {
    native.mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect([updatesItself(), updatesItself()]).toEqual([false, true]);
  });
});

describe("Android update handoff", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    download.mockResolvedValue({ status: 200, uri: apk });
    openInstaller.mockResolvedValue(undefined);
  });

  it("shares the download and installer launch across overlapping taps and allows a later retry", async () => {
    const launch = Promise.withResolvers<void>();
    openInstaller.mockReturnValueOnce(launch.promise);
    const first = downloadAndInstallRelease(release, vi.fn());
    const second = downloadAndInstallRelease(release, vi.fn());

    expect(second).toBe(first);
    await vi.waitFor(() => expect(openInstaller).toHaveBeenCalledExactlyOnceWith(contentUri));
    expect(download).toHaveBeenCalledTimes(1);

    launch.resolve();
    await first;
    await downloadAndInstallRelease(release, vi.fn());
    expect(openInstaller).toHaveBeenCalledTimes(2);
  });

  it("offers a recoverable error and allows retry when Android cannot launch the installer", async () => {
    openInstaller.mockRejectedValueOnce(new Error("Native activity unavailable"));

    await expect(downloadAndInstallRelease(release, vi.fn())).rejects.toThrow("Couldn't open Android's installer");
    await expect(downloadAndInstallRelease(release, vi.fn())).resolves.toBeUndefined();
  });
});
