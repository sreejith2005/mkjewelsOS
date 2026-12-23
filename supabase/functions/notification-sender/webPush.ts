// Web push with WebCrypto only: message encryption (RFC 8291, aes128gcm) and the server's signature (RFC 8292, VAPID).
type Bytes = Uint8Array<ArrayBuffer>;
const text = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64Url(value: string): Bytes {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}
function join(...parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export type VapidKeys = Readonly<{ public: string; private: string }>;
export type PushTarget = Readonly<{ endpoint: string; p256dh: string; auth: string }>;

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!jwk.d) throw new Error("vapid_generation_failed");
  return { public: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), private: jwk.d };
}

function jwkFor(publicKey: Uint8Array, d?: string): JsonWebKey {
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error("invalid_public_key");
  return { kty: "EC", crv: "P-256", x: toBase64Url(publicKey.slice(1, 33)), y: toBase64Url(publicKey.slice(33)), ext: true, ...(d ? { d } : {}) };
}

export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", jwkFor(fromBase64Url(keys.public), keys.private), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (value: unknown) => toBase64Url(text.encode(JSON.stringify(value)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text.encode(unsigned));
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${keys.public}`;
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** `fixed` is only for checking against the RFC's worked example. */
export async function encryptPush(target: PushTarget, message: string, fixed?: Readonly<{ salt: Bytes; public: Bytes; private: string }>): Promise<Bytes> {
  const curve = { name: "ECDH", namedCurve: "P-256" } as const;
  const receiver = fromBase64Url(target.p256dh);
  const receiverKey = await crypto.subtle.importKey("raw", receiver, curve, false, []);
  let senderPublic: Bytes; let senderPrivate: CryptoKey;
  if (fixed) {
    senderPublic = fixed.public;
    senderPrivate = await crypto.subtle.importKey("jwk", jwkFor(fixed.public, fixed.private), curve, false, ["deriveBits"]);
  } else {
    const pair = await crypto.subtle.generateKey(curve, true, ["deriveBits"]) as CryptoKeyPair;
    senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    senderPrivate = pair.privateKey;
  }
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, senderPrivate, 256));
  const ikm = await hkdf(fromBase64Url(target.auth), shared, join(text.encode("WebPush: info\0"), receiver, senderPublic), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, join(text.encode("Content-Encoding: aes128gcm\0")), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, join(text.encode("Content-Encoding: nonce\0")), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(text.encode(message), new Uint8Array([2]))));
  // Header: salt, record size 4096, sender key length, sender key.
  return join(salt, new Uint8Array([0, 0, 16, 0, senderPublic.length]), senderPublic, body);
}
