// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";
import { POSTGREST_METHODS, slimSupabasePlugin } from "./slimSupabase";

const root = path.resolve(import.meta.dirname, "../../..");
const entry = path.join(root, "packages/api-client/node_modules/@supabase/supabase-js/dist/index.mjs");
const bundle = async (slim: boolean) => {
  const result = await build({ configFile: false, logLevel: "silent", plugins: slim ? [slimSupabasePlugin()] : [], build: { write: false, minify: false, lib: { entry, formats: ["es"] } } });
  const output = (Array.isArray(result) ? result[0]! : result) as { output: readonly { code?: string }[] };
  return output.output[0]!.code!;
};
type Client = typeof import("@supabase/supabase-js");
const load = (code: string) => import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`) as Promise<Client>;

/** A live connection that answers like Supabase: the channel is joined, then one row changes. */
const frames: string[] = [];
class Socket {
  static readonly OPEN = 1; readyState = 0; binaryType = ""; bufferedAmount = 0;
  onopen?: () => void; onmessage?: (event: { data: string }) => void; onclose?: (event: { code: number }) => void; onerror?: () => void;
  constructor(readonly url: string) { setTimeout(() => { this.readyState = 1; this.onopen?.(); }); }
  send(frame: string) {
    const [joinRef, ref, topic, event, payload] = JSON.parse(frame) as [string, string, string, string, { config?: unknown }]; frames.push(JSON.stringify([topic, event, payload]));
    const answer = (...message: unknown[]) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(message) }));
    if (event === "phx_join") {
      answer(joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [{ id: 7, event: "INSERT", schema: "public", table: "t", filter: "id=eq.5" }] } });
      answer(null, null, topic, "postgres_changes", { ids: [7], data: { type: "INSERT", schema: "public", table: "t", commit_timestamp: "2026-01-01T00:00:00Z", errors: null, columns: [{ name: "id", type: "int8" }], record: { id: "5" } } });
    } else answer(joinRef, ref, topic, "phx_reply", { status: "ok", response: {} });
  }
  close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
}

/** What the app does with the client, and every request it makes. */
async function use(library: Client) {
  const requests: string[] = []; const events: string[] = [];
  const token = ["{\"alg\":\"HS256\"}", JSON.stringify({ sub: "u1", exp: 4_102_444_800 }), "x"].map((part) => Buffer.from(part).toString("base64url")).join(".");
  const user = { id: "u1", email: "zzq@example.invalid", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const store = new Map<string, string>();
  const client = library.createClient("https://zzq.example.invalid", "anon", {
    auth: { storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: (key) => { store.delete(key); } }, autoRefreshToken: false },
    realtime: { transport: Socket as never },
    global: { fetch: async (url, init) => {
      requests.push(`${init?.method ?? "GET"} ${String(url)} ${typeof init?.body === "string" ? init.body : ""}`);
      const body = String(url).includes("/token") ? { access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4_102_444_800, user } : String(url).includes("/user") ? user : String(url).includes("/sign/") ? { signedURL: "/object/sign/a/b?token=t" } : [{ id: 1 }];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    } },
  });
  frames.length = 0;
  const changed = await new Promise((done) => { const channel = client.channel("live"); channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "t", filter: "id=eq.5" }, (change) => done([change.new, channel.presenceState()])).subscribe(); });
  await client.removeAllChannels();
  client.auth.onAuthStateChange((event) => { events.push(event); });
  const signedIn = await client.auth.signInWithPassword({ email: "zzq@example.invalid", password: "made-up" });
  // JewelOS signs in through its own function and hands the session over.
  const handedOver = await client.auth.setSession({ access_token: token, refresh_token: "r" });
  const results = [changed, [...frames], signedIn.data.user?.id, handedOver.data.session?.user.id, (await client.auth.getSession()).data.session?.user.id, (await client.auth.getUser()).data.user?.id,
    (await client.auth.updateUser({ password: "made-up-2" })).error, (await client.auth.refreshSession()).data.session?.user.id,
    (await client.from("t").select("id").eq("id", 1)).data, (await client.rpc("f", { a: 1 })).data, (await client.from("t").select("id", { count: "exact", head: false }).in("id", [1, 2]).gte("n", 1).lte("n", 2).neq("x", "y").not("z", "is", null).is("w", null).or("a.eq.1,b.eq.2").contains("tags", ["q"]).order("id", { ascending: false }).range(0, 9)).data, (await client.from("t").update({ a: 1 }).eq("id", 1).select().maybeSingle()).error, (await client.from("t").delete().eq("id", 1)).error, (await client.storage.from("a").createSignedUrl("b", 60)).data?.signedUrl,
    (await client.storage.from("a").upload("b", "x")).error, (await client.storage.from("a").remove(["b"])).error, (await client.storage.from("a").list("b")).data, (await client.storage.from("a").info("b")).data, (await client.storage.from("a").createSignedUploadUrl("b")).error?.name ?? null,
    client.channel("c").topic, (await client.auth.signOut()).error, (await client.auth.getSession()).data.session];
  return { requests, events, results };
}

it("leaves out what JewelOS never calls and works as the full client does", async () => {
  // The app must not start using what the build leaves out.
  const sources = ["apps/web/src", "packages/api-client/src", "packages/core/src", "packages/data/src"].flatMap((folder) =>
    readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)).map((name) => path.join(root, folder, name)));
  expect(sources.length).toBeGreaterThan(500);
  expect(sources.filter((file) => /auth\.(admin|mfa|passkey|oauth)\b|presenceState|postgresChangesFilter|\.track\(|signInWithWeb3|signInWithPasskey|registerPasskey|signInAnonymously|auth\.signUp|signInWith(IdToken|Otp|SSO)|verifyOtp|reauthenticate|auth\.(resend|getUserIdentities|linkIdentity|unlinkIdentity)|storage\.(analytics|vectors)\b|uploadToSignedUrl|createSignedUrls|getPublicUrl|(list|get|create|update|empty|delete)Bucket|purge(Bucket)?Cache|getClaims|resetPasswordForEmail|storage\s*\.from\([^)]*\)\s*\.(update|move|copy|download|exists)\(/.test(readFileSync(file, "utf8")))).toEqual([]);
  expect(sources.filter((file) => new RegExp(`\\.(${POSTGREST_METHODS.join("|")})\\(`).test(readFileSync(file, "utf8")))).toEqual([]);
  const [fullCode, slimCode] = [await bundle(false), await bundle(true)];
  expect(fullCode).toContain("IcebergRestCatalog"); expect(fullCode).toContain("/CreateVectorBucket"); expect(slimCode).not.toContain("/CreateVectorBucket");
  expect(fullCode).toContain("grant_type=web3"); expect(slimCode).not.toContain("grant_type=web3"); expect(slimCode).toContain("grant_type=pkce");
  expect(fullCode).toContain("/passkeys/authentication"); expect(slimCode).not.toContain("/passkeys/authentication"); expect(slimCode.length).toBeLessThan(fullCode.length - 30_000);
  for (const part of ["/signup", "/otp", "/sso", "grant_type=id_token", "/reauthenticate", "/user/identities/", "/oauth/authorizations/", "/factors/", "/admin/users", "/admin/custom-providers", "{this.url}/recover", "{this.url}/.well-known/jwks.json", "/object/move", "/object/copy", "/empty`", "application/geo+json"]) { expect(fullCode).toContain(part); expect(slimCode).not.toContain(part); }
  expect(slimCode).toContain("/logout?scope="); expect(fullCode).toContain("closeAndRetry"); expect(slimCode).not.toContain("closeAndRetry"); expect(slimCode).not.toContain("syncDiff");
  const [full, slim] = [await use(await load(fullCode)), await use(await load(slimCode))];
  expect(full.results[0]).toEqual([{ id: 5 }, {}]); expect(JSON.stringify(full.results[1])).toContain("phx_leave"); expect(full.results[2]).toBe("u1"); expect(full.requests.length).toBeGreaterThan(6); expect(full.events).toContain("SIGNED_OUT");
  expect(slim).toEqual(full);
}, 60_000);
