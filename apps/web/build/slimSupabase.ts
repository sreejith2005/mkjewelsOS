import type { Plugin } from "vite";

const no = 'const no = () => { throw new Error("Not part of the JewelOS build"); };\n';
/** Parts of the Supabase client that nothing in JewelOS calls: a name the client imports from each, and nothing behind it. */
const LEFT_OUT: readonly (readonly [file: RegExp, stub: string])[] = [
  // Passkeys and security keys as a second step: JewelOS signs in with an email and password.
  [/\/@supabase\/auth-js\/dist\/module\/lib\/webauthn\.js$/, `${no}export class WebAuthnApi {}\nexport const browserSupportsWebAuthn = () => false;
export const webAuthnAbortService = { createNewAbortSignal: no, cancelCeremony() {} };
export { no as createCredential, no as getCredential, no as deserializeCredentialCreationOptions, no as deserializeCredentialRequestOptions, no as serializeCredentialCreationResponse, no as serializeCredentialRequestResponse };\n`],
  // Signing in with a crypto wallet.
  [/\/@supabase\/auth-js\/dist\/module\/lib\/web3\/ethereum\.js$/, `${no}export { no as createSiweMessage, no as fromHex, no as getAddress, no as toHex };\n`],
  // Analytics buckets (Iceberg tables) of Storage.
  [/\/iceberg-js\/dist\/index\.mjs$/, `${no}export { no as IcebergRestCatalog };\n`],
  // Who else is online, over the live connection: JewelOS only listens for changes.
  [/\/@supabase\/realtime-js\/dist\/module\/phoenix\/presenceAdapter\.js$/, "export default class PresenceAdapter { state = {}; }\n"],
  // Words for servers without WebSocket. A browser has it.
  [/\/@supabase\/realtime-js\/dist\/module\/lib\/websocket-factory\.js$/, "export class WebSocketFactory { static getWebSocketConstructor() { return WebSocket; } static isWebSocketSupported() { return true; } }\nexport default WebSocketFactory;\n"],
  // A helper that writes filters for changed rows: JewelOS writes its two filters itself.
  [/\/@supabase\/realtime-js\/dist\/module\/RealtimePostgresFilterBuilder\.js$/, `${no}export class RealtimePostgresFilterBuilder {}\nexport { no as postgresChangesFilter };\n`],
];

/** The live connection for browsers without WebSocket, between these two marks: every browser JewelOS runs in has it. */
const PHOENIX = /\/@supabase\/phoenix\/priv\/static\/phoenix\.mjs$/;

/** Storage's analytics and vector buckets, between these two marks of its own build; the app keeps files only. */
const STORAGE = /\/@supabase\/storage-js\/dist\/index\.mjs$/;
function between(code: string, mark: string, next: string, stub: string): string | null {
  const [from, until] = [code.indexOf(mark), code.indexOf(next)];
  // Another layout (a new version) is left exactly as it is.
  return from < 0 || until < from ? null : `${code.slice(0, from)}${stub}\n${code.slice(until)}`;
}
/** Of a file the app asks for links, and uploads, lists and removes; buckets themselves are made by migrations. Each method ends at its own closing line. */
const STORAGE_METHODS = ["uploadToSignedUrl", "update", "move", "copy", "createSignedUrls", "download", "exists", "getPublicUrl", "purgeCache", "listBuckets", "getBucket", "createBucket", "updateBucket", "emptyBucket", "deleteBucket", "purgeBucketCache", "listBucketOptionsToQueryString"];
const slimStorage = (code: string) => without(withoutVectors(code), STORAGE_METHODS);
/** Filters and answers of the database client that no page asks for. They are not there at all: the test looks for them in the source. */
const POSTGREST = /\/@supabase\/postgrest-js\/dist\/index\.mjs$/;
export const POSTGREST_METHODS = ["containedBy", "csv", "explain", "geojson", "ilikeAllOf", "ilikeAnyOf", "isDistinct", "likeAllOf", "likeAnyOf", "maxAffected", "notIn", "overlaps", "rangeAdjacent", "rangeGt", "rangeGte", "rangeLt", "rangeLte", "regexIMatch", "regexMatch", "rollback", "stripNulls", "textSearch"];
function without(code: string | null, methods: readonly string[], stub = true): string | null {
  let slim = code;
  for (const name of methods) {
    const found = slim?.match(new RegExp(`^\\t(?:async )?${name}\\(.*\\) \\{$`, "gm")) ?? [];
    // As above: a method that is not there, or there twice, and the file is left exactly as it is.
    if (!slim || found.length !== 1) return null;
    const from = slim.indexOf(`\n${found[0]!}\n`); slim = `${slim.slice(0, from)}${stub ? `\n\t${name}() { throw new Error("Not part of the JewelOS build"); }` : ""}${slim.slice(slim.indexOf("\n\t}\n", from) + 3)}`;
  }
  return slim;
}
const withoutVectors = (code: string) => between(code, "//#region src/packages/StorageAnalyticsClient.ts", "//#region src/StorageClient.ts", "var StorageAnalyticsClient = class {}, StorageVectorsClient = class {}, VectorBucketApi = class {}, VectorDataApi = class {}, VectorIndexApi = class {}, VectorBucketScope = class {}, VectorIndexScope = class {};");
const slimPhoenix = (code: string) => between(code, "// js/phoenix/longpoll.js", "// js/phoenix/presence.js", "var LongPoll = class {};");

/**
 * The same two in the auth client itself: its methods for wallets and for passkeys, each run of them up to the next thing kept. The
 * names stay, because the client ties some of them to itself when it starts.
 */
const AUTH = /\/@supabase\/auth-js\/dist\/module\/GoTrueClient\.js$/;
type Runs = readonly (readonly [names: readonly string[], until: string])[];
const AUTH_METHODS: Runs = [
  // People do not make their own account: an administrator does.
  [["signInAnonymously", "signUp"], "    async signInWithPassword("],
  [["signInWithEthereum", "signInWithSolana"], "    async _exchangeCodeForSession("],
  // Codes by mail or text message, company sign-in (SSO), tokens of other providers, and accounts linked to them.
  [["signInWithIdToken", "signInWithOtp", "verifyOtp", "signInWithSSO", "reauthenticate", "_reauthenticate", "resend"], "    async getSession("],
  [["getUserIdentities", "linkIdentity", "linkIdentityOAuth", "linkIdentityIdToken", "unlinkIdentity"], "    async _refreshAccessToken("],
  [["signInWithPasskey", "registerPasskey", "_startPasskeyRegistration", "_verifyPasskeyRegistration", "_startPasskeyAuthentication", "_verifyPasskeyAuthentication", "_listPasskeys", "_updatePasskey", "_deletePasskey"], "}\nGoTrueClient.nextInstanceID"],
  // A second step at sign-in, and being the sign-in of other sites. JewelOS has neither.
  [["_unenroll", "_enroll", "_verify", "_challenge", "_challengeAndVerify", "_listFactors", "_getAuthenticatorAssuranceLevel", "_getAuthorizationDetails", "_approveAuthorization", "_denyAuthorization", "_listOAuthGrants", "_revokeOAuthGrant",
    // Checking a sign-in token without asking the server: the database does that with every request.
    "fetchJwk", "getClaims"], "    async signInWithPasskey("],
  // A new password comes from an administrator or from Settings, not by mail.
  [["resetPasswordForEmail"], "    async getUserIdentities("],
];
/** Account administration needs the service key, which never reaches a browser. Its signOut stays: every sign-out goes through it. */
const ADMIN = /\/@supabase\/auth-js\/dist\/module\/GoTrueAdminApi\.js$/;
const ADMIN_METHODS: Runs = [
  [["inviteUserByEmail", "generateLink", "createUser", "listUsers", "getUserById", "updateUserById", "deleteUser", "_listFactors", "_deleteFactor", "_listOAuthClients", "_createOAuthClient", "_getOAuthClient", "_updateOAuthClient",
    "_deleteOAuthClient", "_regenerateOAuthClientSecret", "_listCustomProviders", "_createCustomProvider", "_getCustomProvider", "_updateCustomProvider", "_deleteCustomProvider", "_adminListPasskeys", "_adminDeletePasskey"], "}\n//# sourceMappingURL"],
];
function slimMethods(code: string, runs: Runs): string | null {
  let slim = code;
  for (const [names, until] of runs) {
    const from = slim.indexOf(`    async ${names[0]}(`);
    const end = from < 0 ? -1 : slim.indexOf(until, from);
    const found = from < 0 || end < from ? [] : [...slim.slice(from, end).matchAll(/^ {4}(?:async )?(\w+)\(.*\) \{$/gm)].map((method) => method[1]);
    // As above: another layout, or a method that is not on the list, and the file is left exactly as it is.
    if (found.join() !== names.join()) return null;
    slim = `${slim.slice(0, from)}${names.map((name) => `    async ${name}() { throw new Error("Not part of the JewelOS build"); }\n`).join("")}${slim.slice(end)}`;
  }
  return slim;
}

/**
 * The Supabase client without passkeys, wallet sign-in, codes by mail or text, linked accounts, a second step, account administration, being the sign-in of other sites, analytics and
 * vector buckets, managing buckets, who is online, and live connections without WebSocket (about 15 KB gzip less). Everything else is untouched.
 */
export function slimSupabasePlugin(): Plugin {
  return { name: "jewelos:slim-supabase", apply: "build", enforce: "pre", transform(code, id) {
    const file = id.replaceAll("\\", "/");
    const runs = AUTH.test(file) ? AUTH_METHODS : ADMIN.test(file) ? ADMIN_METHODS : null;
    const slim = STORAGE.test(file) ? slimStorage(code) : POSTGREST.test(file) ? without(code, POSTGREST_METHODS, false) : PHOENIX.test(file) ? slimPhoenix(code) : runs ? slimMethods(code, runs) : null;
    if (slim) return { code: slim, map: null };
    const stub = LEFT_OUT.find(([match]) => match.test(file))?.[1];
    return stub === undefined ? null : { code: stub, map: null };
  } };
}
