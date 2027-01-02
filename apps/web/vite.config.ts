import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { slimExceljsPlugin } from "./build/slimExceljs.ts";
import { slimRrulePlugin } from "./build/slimRrule.ts";
import { slimSupabasePlugin } from "./build/slimSupabase.ts";
import { startupPreloadPlugin } from "./build/startupPreload.ts";

const webSource = fileURLToPath(new URL("./src", import.meta.url));

// "@/..." is this app's src alias. (Vite applies resolve.alias before any plugin, so the alias
// itself lives here.)
function sourceRootAlias(): Plugin {
  return {
    name: "jewelos:source-root-alias",
    enforce: "pre",
    resolveId(source, importer, options) {
      if (!source.startsWith("@/")) return null;
      const root = webSource;
      const queryStart = source.indexOf("?");
      const file = queryStart === -1 ? source.slice(2) : source.slice(2, queryStart);
      const query = queryStart === -1 ? "" : source.slice(queryStart);
      return this.resolve(`${path.join(root, file)}${query}`, importer, { ...options, skipSelf: true });
    },
  };
}

// Rules of a few lines that many pages share were a file each: nine names, requests and compressions for about 2 KB. One file is
// smaller and one request. Only modules that import nothing else belong here: what they import would come along into the start of the app.
const SMALL_RULES = /(packages\/core\/src\/(staleSave|taskType|taskLinks|weekOff|dayHalfDeadline|userCredentials|navigationGroups|settings\/companyInterface|reports\/csv|fms\/(taskBoardPath|assignedWork|recordNaming)|analytics\/followUps)|features\/attendance\/shift|\/(crmSessionReset|missingRpc|revealPageDetail|readRetry|data\/src\/runtime))\.ts$/;

// The same for short files the app always loads to start: one file instead of some twenty, 10 KB gzip less in all and 7 KB less to start.
// Only files that start the app anyway belong here (.vite/manifest.json: the entry and what it imports); another would make the start heavier.
const START_PARTS = /(packages\/core\/src\/(customerMaster\/(paths|crmMenu)|roleMenu|marketing\/menu|settings\/(featureRegistry|sectionAvailability)|recording|notifications\/(delivery|inbox))|packages\/api-client\/src\/supabase|packages\/data\/src\/(writeErrors|customers\/crmStore|profile\/photos|settings\/companyInterface)|apps\/web\/src\/(lib\/(format|useMediaQuery|features|lazyPage)|components\/(SectionMaintenanceNotice|InfoNote|ds)|features\/(profile\/(PersonAvatar|photoStore)|notifications\/api|recording\/nativeCapture)))\.tsx?$/;

export default defineConfig({
  // Every file is named in many others, and names compress badly: seven random characters (the fewest allowed) and no words are 16 KB gzip less.
  // Which page a file belongs to is in .vite/manifest.json. The start file keeps its name: the update check looks for it (UpdateGate.tsx).
  build: { manifest: true, rolldownOptions: { output: { entryFileNames: "assets/[name]-[hash:7].js", chunkFileNames: "assets/[hash:7].js", assetFileNames: "assets/[name]-[hash:7][extname]", codeSplitting: { groups: [{ name: "small-rules", test: SMALL_RULES }, { name: "start-parts", test: START_PARTS }] } } } },
  // ExcelJS without its shims for browsers too old to run this app (20 KB gzip less). Tests keep its Node build.
  // SheetJS as its own small build: .xlsx and .csv, the only files the app opens with it (59 KB gzip less than with .xls, .xlsb and others).
  resolve: { alias: process.env.VITEST ? [] : [{ find: /^exceljs$/, replacement: "exceljs/dist/exceljs.bare.min.js" }, { find: /^xlsx$/, replacement: "xlsx/dist/xlsx.mini.min.js" }] },
  plugins: [sourceRootAlias(), slimExceljsPlugin(), slimRrulePlugin(), slimSupabasePlugin(), startupPreloadPlugin(), react()],
  test: {
    setupFiles: ["./src/test/historySetup.ts"],
    env: {
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_ANON_KEY: "test-anon-key",
    },
  },
});
