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
| `RELEASE_SITE` | first `https://mkjewels-os.vercel.app`, then `https://app.mkjewels.net` |

- **Staged updates** (`apps/web/build/release.mjs`) copy the version everyone has from `RELEASE_SITE`. Without it, or when it cannot be read,
  the build fails and the live site stays. Change it to the new address after the first good deploy, before Vercel is removed.
- `apps/web/public/_headers` keeps built files cached; `assets/404.html` makes a missing file a 404. Without it Pages would answer with
  index.html. There must be no `404.html` at the top: that would switch off page addresses such as `/tasks`.

Order: deploy on Cloudflare, test on its `pages.dev` address, add `app.mkjewels.net`, change `RELEASE_SITE`, then `JEWELOS_APP_URL`,
`GOOGLE_CALENDAR_APP_URL` and `RECORDER_ALLOWED_ORIGINS`, then an Android release with the new origin (`apps/mobile/.env`,
`$ExpectedWebOrigin` in the release scripts). **Remove Vercel only when no phone uses an app built for the old address:** that app opens
nothing else, and its page is the only way it shows JewelOS. `vercel.json` is deleted last.

**State 2026-12-29:** Cloudflare serves both addresses beside Vercel, the same version. The release scripts now build for the new
address and stop when the finished app has the old one. Next: `RELEASE_SITE`, the Android release, then the secrets.

Checked 2026-12-28 with `wrangler pages dev`: page addresses, built files, a missing file, headers. Not checked: a real Cloudflare build,
and training videos on an iPhone (it asks for parts of a file).
