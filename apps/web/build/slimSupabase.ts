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
];

/** Storage's analytics and vector buckets, between these two marks of its own build; the app keeps files only. */
const STORAGE = /\/@supabase\/storage-js\/dist\/index\.mjs$/;
const [FROM, UNTIL] = ["//#region src/packages/StorageAnalyticsClient.ts", "//#region src/StorageClient.ts"];
function slimStorage(code: string): string | null {
  const [from, until] = [code.indexOf(FROM), code.indexOf(UNTIL)];
  // Another layout (a new version) is left exactly as it is.
  if (from < 0 || until < from) return null;
  return `${code.slice(0, from)}var StorageAnalyticsClient = class {}, StorageVectorsClient = class {}, VectorBucketApi = class {}, VectorDataApi = class {}, VectorIndexApi = class {}, VectorBucketScope = class {}, VectorIndexScope = class {};\n${code.slice(until)}`;
}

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
  [["_unenroll", "_enroll", "_verify", "_challenge", "_challengeAndVerify", "_listFactors", "_getAuthenticatorAssuranceLevel", "_getAuthorizationDetails", "_approveAuthorization", "_denyAuthorization", "_listOAuthGrants", "_revokeOAuthGrant"], "    async fetchJwk("],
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
 * The Supabase client without passkeys, wallet sign-in, codes by mail or text, linked accounts, a second step, account administration, being the sign-in of other sites, and analytics and
 * vector buckets (over 10 KB gzip less). Everything else is untouched.
 */
export function slimSupabasePlugin(): Plugin {
  return { name: "jewelos:slim-supabase", apply: "build", enforce: "pre", transform(code, id) {
    const file = id.replaceAll("\\", "/");
    if (STORAGE.test(file)) { const slim = slimStorage(code); return slim ? { code: slim, map: null } : null; }
    const runs = AUTH.test(file) ? AUTH_METHODS : ADMIN.test(file) ? ADMIN_METHODS : null;
    if (runs) { const slim = slimMethods(code, runs); return slim ? { code: slim, map: null } : null; }
    const stub = LEFT_OUT.find(([match]) => match.test(file))?.[1];
    return stub === undefined ? null : { code: stub, map: null };
  } };
}
