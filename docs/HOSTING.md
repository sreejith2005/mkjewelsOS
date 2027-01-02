# Hosting the web app without Vercel

Owner decision 2026-12-28: leave Vercel. JewelOS is static files plus Supabase, so only the host changes; the data stays where it is.
Target: Cloudflare Pages at `https://app.mkjewels.net`. DNS stays at GoDaddy and `mkjewels.net` keeps its own website.

| Cloudflare Pages setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `pnpm install --frozen-lockfile && pnpm --filter web build` |
| Output directory | `apps/web/dist` (root directory empty) |
| `NODE_VERSION` / `PNPM_VERSION` | `22` / the version in `packageManager` (package.json) |
| `SKIP_DEPENDENCY_INSTALL` | `1` |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | as in Vercel; never a service key |
| `RELEASE_SITE` | `https://app.mkjewels.net` |

- **Staged updates** (`apps/web/build/release.mjs`) copy the version everyone has from `RELEASE_SITE`. Without it, or when it cannot be read,
  the build fails and the live site stays. It must never be the old Vercel address, which answers nothing any more.
- `apps/web/public/_headers` keeps built files cached; `assets/404.html` makes a missing file a 404. Without it Pages would answer with
  index.html. There must be no `404.html` at the top: that would switch off page addresses such as `/tasks`.

Order: deploy on Cloudflare, test on its `pages.dev` address, add `app.mkjewels.net`, change `RELEASE_SITE`, then `JEWELOS_APP_URL`,
`GOOGLE_CALENDAR_APP_URL` and `RECORDER_ALLOWED_ORIGINS`, then an Android release with the new origin (`apps/mobile/.env`,
`$ExpectedWebOrigin` in the release scripts). **Remove Vercel only when no phone uses an app built for the old address:** that app opens
nothing else, and its page is the only way it shows JewelOS. `vercel.json` is deleted last.

**State 2027-01-02:** the owner paused the Vercel project; `https://mkjewels-os.vercel.app` answers 503 and `https://app.mkjewels.net` is the
only address. A saved sign-in belongs to one address, so people coming from the old one sign in once. An Android app older than 1.0.29 opens
only the old address and needs the current APK. `vercel.json` and the Vercel part of `release.mjs` stay until the Vercel project is deleted.

Checked 2026-12-28 with `wrangler pages dev`: page addresses, built files, a missing file, headers. Not checked: a real Cloudflare build,
and training videos on an iPhone (it asks for parts of a file).
