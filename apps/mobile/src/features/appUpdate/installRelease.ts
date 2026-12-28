// The legacy entry point is the one that reports download progress; its
// methods throw when imported from the package root (MOBILE_PARITY_PLAYBOOK §6).
import * as LegacyFileSystem from "expo-file-system/legacy";
import { requireOptionalNativeModule } from "expo";
import type { ReleaseManifest } from "./releaseManifest";

const DOWNLOAD_PREFIX = "JewelOS-";
const updater = requireOptionalNativeModule<{ openInstaller(uri: string): Promise<void>; updatesItself(): boolean }>("JewelOSUpdater");

/** Whether this build installs its own updates. The Google Play build does not: Play updates it. */
export function updatesItself(): boolean {
  return updater?.updatesItself() ?? true;
}
let activeInstall: Promise<void> | null = null;

/**
 * Downloads the release APK into the app cache and hands it to Android's
 * package installer.
 *
 * Android itself shows the Install confirmation, and the first time it asks
 * the person to allow JewelOS to install apps, so nothing is installed without
 * them agreeing. The new APK must be signed with the same upload key as the
 * installed one, or Android refuses to replace it.
 */
export function downloadAndInstallRelease(
  manifest: ReleaseManifest,
  onProgress: (fraction: number | null) => void,
): Promise<void> {
  // A second tap can arrive before React disables the button. Keep one owner
  // of the cached APK through download, validation and handoff.
  activeInstall ??= performInstall(manifest, onProgress).finally(() => {
    activeInstall = null;
  });
  return activeInstall;
}

async function performInstall(
  manifest: ReleaseManifest,
  onProgress: (fraction: number | null) => void,
): Promise<void> {
  if (!updater) throw new Error("Use the browser to download this update.");
  const cache = LegacyFileSystem.cacheDirectory;
  if (!cache) throw new Error("This phone has no cache folder to download the update into.");

  await removeEarlierDownloads(cache);
  const target = `${cache}${DOWNLOAD_PREFIX}${manifest.versionCode}.apk`;
  const download = LegacyFileSystem.createDownloadResumable(
    manifest.apkUrl,
    target,
    {},
    ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
      onProgress(totalBytesExpectedToWrite > 0 ? totalBytesWritten / totalBytesExpectedToWrite : null);
    },
  );
  const result = await download.downloadAsync();
  if (!result || result.status !== 200) {
    throw new Error(`The update could not be downloaded${result ? ` (HTTP ${result.status})` : ""}.`);
  }

  if (manifest.sizeBytes !== null) {
    const info = await LegacyFileSystem.getInfoAsync(result.uri);
    if (!info.exists || info.size !== manifest.sizeBytes) {
      await LegacyFileSystem.deleteAsync(result.uri, { idempotent: true });
      throw new Error("The download was incomplete. Check the connection and try again.");
    }
  }

  try {
    const contentUri = await LegacyFileSystem.getContentUriAsync(result.uri);
    await updater.openInstaller(contentUri);
  } catch {
    throw new Error("Couldn't open Android's installer. Try again or download in your browser.");
  }
}

/** Each APK is ~40 MB; keep only the one being installed. */
async function removeEarlierDownloads(cache: string): Promise<void> {
  const names = await LegacyFileSystem.readDirectoryAsync(cache).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.startsWith(DOWNLOAD_PREFIX) && name.endsWith(".apk"))
      .map((name) => LegacyFileSystem.deleteAsync(`${cache}${name}`, { idempotent: true })),
  );
}
