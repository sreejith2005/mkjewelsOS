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
 * The Supabase client without passkeys, wallet sign-in, analytics and vector buckets (6 KB gzip less). Everything else is untouched:
 * its account administration looks unused too, but signing out goes through it.
 */
export function slimSupabasePlugin(): Plugin {
  return { name: "jewelos:slim-supabase", apply: "build", enforce: "pre", transform(code, id) {
    const file = id.replaceAll("\\", "/");
    if (STORAGE.test(file)) { const slim = slimStorage(code); return slim ? { code: slim, map: null } : null; }
    const stub = LEFT_OUT.find(([match]) => match.test(file))?.[1];
    return stub === undefined ? null : { code: stub, map: null };
  } };
}
