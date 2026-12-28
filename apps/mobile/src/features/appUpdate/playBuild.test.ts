import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../android/app/${path}`, import.meta.url).href), "utf8");

it("leaves out of the Play bundle what Play does not allow, and nothing out of the company's APK", () => {
  const play = read("src/play/AndroidManifest.xml");
  const main = read("src/main/AndroidManifest.xml");
  for (const name of ["REQUEST_INSTALL_PACKAGES", "READ_MEDIA_IMAGES"]) {
    expect(play).toMatch(new RegExp(`"android\\.permission\\.${name}" tools:node="remove"`));
    expect(main).toContain(`"android.permission.${name}"/>`);
  }
  expect(read("build.gradle")).toMatch(/if \(findProperty\('jewelosPlay'\) == 'true'\) \{\s+sourceSets\.release\.manifest\.srcFile 'src\/play\/AndroidManifest\.xml'/);
});
