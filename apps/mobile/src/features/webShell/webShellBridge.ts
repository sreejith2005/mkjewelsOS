/**
 * Native side of the JewelOS web shell: the app shows the JewelOS web app (the same build that is
 * deployed to the web origin) full screen in one WebView, so the app and the web never differ.
 * Owner decision 2026-10-15, replacing the per-screen native rewrite.
 *
 * The page owns its own sign-in and session (web storage persisted by the WebView). The app holds
 * no session and no token; it only:
 *   - keeps top-level navigation on the configured web origin and opens everything else outside;
 *   - saves files the page builds in memory (blob:/data: downloads), which a WebView cannot save;
 *   - follows the page's theme for the status-bar strip and its own dialogs.
 * Messages are accepted only from a page on the web origin, and only in the shapes below.
 * Pure: no React Native import, so it is unit-tested under Node.
 */

/** Added to the WebView user agent, so the web can tell it is inside the app. */
export const WEB_SHELL_USER_AGENT_TOKEN = "JewelOSApp/1";

/** Namespace of every page -> app message. */
export const WEB_SHELL_MESSAGE_NAMESPACE = "jewelos-shell/1";

/** Largest file the page may hand to the app for saving (bytes, before base64). */
export const WEB_SHELL_MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;

/** Schemes that belong to another app on the phone (dialer, mail, SMS, WhatsApp, maps, ...). */
const OUTSIDE_APP_SCHEMES = new Set(["tel:", "mailto:", "sms:", "smsto:", "whatsapp:", "geo:", "intent:", "upi:"]);

export type WebShellNavigation = "allow" | "outside" | "block";

/**
 * What to do with a navigation of the WebView. Only the top frame is decided here: the app keeps
 * that frame on the web origin. A sub-frame may load https or an inert document only.
 */
export function webShellNavigation(rawUrl: string, origin: string, isTopFrame = true): WebShellNavigation {
  if (rawUrl === "about:blank") return "allow";
  let url: URL;
  try { url = new URL(rawUrl); } catch { return "block"; }
  if (!isTopFrame) return url.protocol === "https:" || url.protocol === "data:" || url.protocol === "blob:" ? "allow" : "block";
  if (url.username || url.password) return "block";
  // A blob: URL reports its creator's origin, so the protocol is checked before the origin.
  if (url.protocol === "https:" || url.protocol === "http:") return url.origin === origin ? "allow" : "outside";
  if (OUTSIDE_APP_SCHEMES.has(url.protocol)) return "outside";
  return "block";
}

/** True when a message's sender page is on the web origin. */
export function isFromWebOrigin(senderUrl: string | undefined, origin: string): boolean {
  if (!senderUrl) return false;
  try { return new URL(senderUrl).origin === origin; } catch { return false; }
}

/**
 * Pages whose screen is kept out of screenshots, recordings and the recent-apps preview
 * (CRM data protection, 2026-12-15): CRM, CRM V2 and the Client database, all under /crm.
 * Decided from the WebView's own address, never from a message the page sends.
 */
export function screenProtectedPath(rawUrl: string, origin: string): boolean {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return false; }
  if (url.origin !== origin) return false;
  return url.pathname === "/crm" || url.pathname.startsWith("/crm/");
}

/** RN WebView's legacy JavaScript bridge reports the top URL for iframe messages. */
export function isRecorderBridgeAuthorized(raw: string, expectedNonce: string | null): boolean {
  return isBridgeAuthorized(raw, expectedNonce);
}

/** The calling bridge has its own per-shell nonce, so a page script that can reach one native module cannot reach the other by guessing. */
export function isCallsBridgeAuthorized(raw: string, expectedNonce: string | null): boolean {
  return isBridgeAuthorized(raw, expectedNonce);
}

function isBridgeAuthorized(raw: string, expectedNonce: string | null): boolean {
  if (!expectedNonce || !/^[a-f0-9]{64}$/.test(expectedNonce)) return false;
  try {
    const value: unknown = JSON.parse(raw);
    return !!value && typeof value === "object" && "bridgeNonce" in value && value.bridgeNonce === expectedNonce;
  } catch { return false; }
}

/** The page theme, its header colour (status-bar strip) and the colour at its bottom edge. */
export type WebShellTheme = Readonly<{ theme: "light" | "dark"; barColour: string | null; bottomColour: string | null }>;
export type WebShellDownload = Readonly<{ fileName: string; mimeType: string; base64: string }>;
/**
 * The safe-area insets the page itself sees, in CSS pixels. A recent Android WebView reports the
 * status and gesture bars to the page, and the web pads for them; where it does, the app must not
 * pad as well.
 */
export type WebShellInsets = Readonly<{ top: number; bottom: number }>;
export type RecorderScope = Readonly<{ id: string; tenant_id: string; branch_id: string; employee_id: string; device_id: string; next_sequence?: number }>;
export type RecorderCommand =
  | Readonly<{ kind: "recorder.start"; requestId: string; session: RecorderScope; ticket: string; expires_at: string; upload_url: string; stream_url: string }>
  | Readonly<{ kind: "recorder.pause" | "recorder.resume" | "recorder.stop"; requestId: string; sessionId: string }>
  /** Continue with its upload permission in one command, so that the two can never overtake each other. */
  | Readonly<{ kind: "recorder.resume"; requestId: string; sessionId: string; session: RecorderScope; ticket: string; expires_at: string; upload_url: string; stream_url: string }>
  | Readonly<{ kind: "recorder.events"; requestId: string }>
  | Readonly<{ kind: "recorder.status"; requestId: string; sessionId?: string }>;
/**
 * JewelOS Calling (migration 0588): the page asks the app to dial over the phone's own SIM, to hand over the calls
 * that ended (with the call log's answer and talk time and the phone's own recording), to upload one recording to a
 * one-time storage address, and to forget calls the server has taken.
 */
export type CallsStore = "v1" | "v2";
export type CallsCommand =
  | Readonly<{ kind: "calls.dial"; requestId: string; callId: string; number: string; store: CallsStore }>
  | Readonly<{ kind: "calls.pending" | "calls.status" | /** App 7 (migration 0665): the SIMs in this phone, and that the person just said which one is official. */ "calls.sims" | "calls.sims_changed"
      | /** App 8 (migration 0668): what Call Diagnostics shows about the phone, and "Retry connection". */ "calls.diagnostics" | "calls.restart"; requestId: string }>
  | Readonly<{ kind: "calls.upload"; requestId: string; entryId: string; url: string; mime: string }>
  | Readonly<{ kind: "calls.ack"; requestId: string; entryIds: readonly string[] }>
  | Readonly<{ kind: "calls.settings"; requestId: string; incoming?: boolean; whatsapp?: boolean; popup?: boolean }>
  // App 2 (migration 0591): Android's permission screens, a ringing client, and WhatsApp calls placed from JewelOS.
  // App 3 (migration 0594): "app" opens the app's own Android settings, for a permission refused for good.
  // "recorder": the Phone app's call settings, to switch auto call recording on (owner 2026-12-21).
  // App 4 (migration 0600): "battery" asks Android to let the app run without battery limits. App 6 (migration 0657):
  // "autostart" opens the phone maker's own list of apps that may run in the background (Xiaomi, Oppo, Vivo...).
  | Readonly<{ kind: "calls.access"; requestId: string; what: "notifications" | "overlay" | "app" | "recorder" | "battery" | "autostart" | "popup_background" }>
  // App 9: every call on an official SIM shows "Add interaction" (the person may call, and this phone has such a SIM). The
  // answer names the call it was pressed for, once.
  | Readonly<{ kind: "calls.form"; requestId: string; on: boolean }>
  | Readonly<{ kind: "calls.mark"; requestId: string; number: string }>
  | Readonly<{ kind: "calls.whatsapp"; requestId: string; callId: string; number: string; store: CallsStore }>
  // App 4 (migration 0600): phone alerts without Firebase. The page registers the phone with JewelOS and hands the app
  // the device id and secret it got; the app never gets the person's session.
  | Readonly<{ kind: "alerts.status" | "alerts.unregister"; requestId: string }>
  // App 5 (migration 0620): is the phone's position made up by a fake location app? Asked at every check-in.
  | Readonly<{ kind: "location.check"; requestId: string }>
  | Readonly<{ kind: "alerts.register"; requestId: string; url: string; anonKey: string; deviceId: string; secret: string }>;

/**
 * What this app's calling can do: 1 calling (0588), 2 WhatsApp calls and the after-call popup (0591), 3 every call
 * from Android's call history, logging that stays on once allowed, and the app's settings screen (0594), 4 the
 * after-call form floating over any screen and phone alerts without Firebase (0600), 5 the fake location check (0620),
 * 6 the phone hands its calls over by itself, without a page (0657), 7 which SIM a call was
 * on, so only official numbers' calls are taken where the company asks for that (0665), 8 every request is answered,
 * never held up by the network, and Call Diagnostics (0668), 9 "Add interaction" over any screen after every call on an
 * official SIM, and Xiaomi's and Vivo's own pop-up permission. The same number is CallSync.kt's APP_VERSION.
 */
export const CALLS_BRIDGE_VERSION = 9;
/**
 * Every request the native calls module answers. The one list: the parser takes these kinds and the app's screen passes
 * them on. (App 7 had a list of its own in the screen, without "calls.sims": that request was dropped without an answer.)
 */
const CALLS_KINDS: Readonly<Record<CallsCommand["kind"], true>> = {
  "calls.dial": true, "calls.pending": true, "calls.status": true, "calls.sims": true, "calls.sims_changed": true, "calls.form": true, "calls.diagnostics": true, "calls.restart": true,
  "calls.upload": true, "calls.ack": true, "calls.settings": true, "calls.access": true, "calls.mark": true, "calls.whatsapp": true,
  "alerts.status": true, "alerts.register": true, "alerts.unregister": true, "location.check": true,
};
const isCallsKind = (kind: unknown): kind is CallsCommand["kind"] => typeof kind === "string" && Object.prototype.hasOwnProperty.call(CALLS_KINDS, kind);
export function isCallsCommand(message: WebShellMessage): message is CallsCommand { return isCallsKind(message.kind); }

/** What a failed request says to the page; anything else is "command_rejected". */
export const CALLS_ERROR_CODES: readonly string[] = ["permission_denied", "permission_blocked", "activity_required", "unsupported_device", "calls_unavailable", "no_dialer", "no_whatsapp", "no_recording", "unknown_entry", "upload_failed"];
export function callsErrorCode(error: unknown): string {
  return error instanceof Error && CALLS_ERROR_CODES.includes(error.message) ? error.message : "command_rejected";
}
export function callsRefusal(requestId: string, code: string): string {
  return JSON.stringify({ kind: "calls.reply", requestId, ok: false, error: code });
}

/** The request id of a calls request this app cannot read (a newer page, or a wrong shape): it is refused, not left waiting. */
export function unreadableCallsRequest(raw: string): string | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { ns, kind, requestId } = value as Record<string, unknown>;
    return ns === WEB_SHELL_MESSAGE_NAMESPACE && typeof kind === "string" && /^(calls|alerts|location)\.[a-z_]{1,40}$/.test(kind) && typeof requestId === "string" && CALLS_REQUEST_ID.test(requestId) ? requestId : null;
  } catch { return null; }
}
/** A recording goes only to a one-time Supabase Storage upload address of the call-recordings bucket. */
export const CALLS_UPLOAD_PATH = "/storage/v1/object/upload/sign/call-recordings/";
/** The audio types the call-recordings bucket takes (migration 0588). */
export const CALLS_RECORDING_MIME_TYPES: readonly string[] = ["audio/mpeg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/amr", "audio/3gpp", "audio/ogg", "audio/opus", "audio/wav", "audio/x-wav", "audio/webm"];
export type WebShellMessage =
  | RecorderCommand
  | CallsCommand
  | Readonly<{ kind: "theme" } & WebShellTheme>
  | Readonly<{ kind: "insets" } & WebShellInsets>
  | Readonly<{ kind: "download" } & WebShellDownload>
  | Readonly<{ kind: "download-failed"; reason: "too-large" | "unreadable" }>;

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
/** base64 length for the byte limit, so an oversized payload is refused before decoding. */
const MAX_BASE64_LENGTH = Math.ceil(WEB_SHELL_MAX_DOWNLOAD_BYTES / 3) * 4;

/**
 * A file name that is safe as the last segment of a path in the app's cache: no folders, no
 * control or reserved characters, no leading dots, and a bounded length that keeps the extension.
 */
export function safeDownloadName(raw: unknown): string {
  const base = (typeof raw === "string" ? raw : "").split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  let name = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").replace(/^[.\s]+/, "").trim();
  if (name.length > 120) {
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    name = name.slice(0, 120 - extension.length) + extension;
  }
  return name || "download";
}

const hexColour = (value: unknown): string | null =>
  typeof value === "string" && HEX_COLOUR.test(value.trim()) ? value.trim() : null;

/** Parses one page message. Anything unexpected is null and is ignored. */
export function parseWebShellMessage(raw: string): WebShellMessage | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  if (message.ns !== WEB_SHELL_MESSAGE_NAMESPACE) return null;
  if (isCallsKind(message.kind)) return parseCallsCommand(message);
  switch (message.kind) {
    case "recorder.start":
    case "recorder.pause":
    case "recorder.resume":
    case "recorder.stop":
    case "recorder.status":
    case "recorder.events":
      return parseRecorderCommand(message);
    case "theme": {
      if (message.theme !== "light" && message.theme !== "dark") return null;
      return { kind: "theme", theme: message.theme, barColour: hexColour(message.color), bottomColour: hexColour(message.bottom) };
    }
    case "download": {
      const { base64 } = message;
      if (typeof base64 !== "string" || base64.length === 0 || base64.length > MAX_BASE64_LENGTH || !BASE64.test(base64)) return null;
      const mimeType = typeof message.mimeType === "string" && MIME_TYPE.test(message.mimeType) ? message.mimeType : "application/octet-stream";
      return { kind: "download", fileName: safeDownloadName(message.name), mimeType, base64 };
    }
    case "insets": {
      const inset = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 400 ? value : null);
      const top = inset(message.top);
      const bottom = inset(message.bottom);
      return top === null || bottom === null ? null : { kind: "insets", top, bottom };
    }
    case "download-failed":
      return { kind: "download-failed", reason: message.reason === "too-large" ? "too-large" : "unreadable" };
    default:
      return null;
  }
}

/** Light status-bar icons on a dark strip, dark icons on a light one. */
export function statusBarStyleFor(barColour: string): "light" | "dark" {
  if (!HEX_COLOUR.test(barColour)) return "dark";
  let hex = barColour.slice(1);
  if (hex.length === 3) hex = hex.split("").map((digit) => digit + digit).join("");
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance < 0.4 ? "light" : "dark";
}

/**
 * The web path an incoming link asks for: `jewelos://tasks/123` or a link on the web origin.
 * Anything else, including a protocol-relative path, is null.
 */
export function incomingWebPath(raw: string, origin: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password) return null;
  let path: string;
  if (url.protocol === "jewelos:") path = `${url.hostname ? `/${url.hostname}` : ""}${url.pathname}${url.search}${url.hash}`;
  else if (url.origin === origin) path = `${url.pathname}${url.search}${url.hash}`;
  else return null;
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.startsWith("//") || path.startsWith("/\\")) return null;
  return path;
}

/**
 * Runs in the page before its own scripts (top frame only). It must stay small, dependency-free
 * ES2017, and must never change what the page does except for the two things it reports:
 *   - a click on an `<a download>` whose target is a blob:/data: URL (including the detached
 *     `anchor.click()` pattern the web uses) is handed to the app as base64, because a WebView
 *     cannot save such a file itself. The Blob is kept from `URL.createObjectURL` for a minute,
 *     because the web revokes the URL right after the click;
 *   - the page theme (`<html data-theme>` and the `theme-color` meta the web keeps in step) and
 *     the colour at the page's bottom edge, re-read on theme and route changes, so the strips
 *     above and below the page (status bar, gesture bar) match it;
 *   - the safe-area insets the page sees, so the app pads only where the web does not.
 */
export function webShellInjectedScript(nonce?: string, callsNonce?: string): string {
  return `(function () {
  if (window.top !== window) return;
  if (window.__jewelosShell) return;
  window.__jewelosShell = true;
  ${nonce && /^[a-f0-9]{64}$/.test(nonce) ? `window.__jewelosRecorderBridgeNonce = ${JSON.stringify(nonce)}; window.__jewelosRecorderVersion = 1; window.__jewelosRecorderContinue = 1;` : ""}
  ${callsNonce && /^[a-f0-9]{64}$/.test(callsNonce) ? `window.__jewelosCallsBridgeNonce = ${JSON.stringify(callsNonce)}; window.__jewelosCallsVersion = ${CALLS_BRIDGE_VERSION};` : ""}
  var NS = ${JSON.stringify(WEB_SHELL_MESSAGE_NAMESPACE)};
  var MAX = ${WEB_SHELL_MAX_DOWNLOAD_BYTES};
  function post(message) {
    message.ns = NS;
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  }
  var blobs = new Map();
  var createObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function (object) {
    var url = createObjectURL(object);
    if (object instanceof Blob) {
      blobs.set(url, object);
      setTimeout(function () { blobs.delete(url); }, 60000);
    }
    return url;
  };
  function send(blob, name) {
    if (blob.size > MAX) { post({ kind: "download-failed", reason: "too-large" }); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var result = String(reader.result || "");
      post({ kind: "download", name: name, mimeType: blob.type, base64: result.slice(result.indexOf(",") + 1) });
    };
    reader.onerror = function () { post({ kind: "download-failed", reason: "unreadable" }); };
    reader.readAsDataURL(blob);
  }
  function intercept(anchor) {
    if (!anchor || !anchor.hasAttribute || !anchor.hasAttribute("download")) return false;
    var href = anchor.href || "";
    if (href.indexOf("blob:") !== 0 && href.indexOf("data:") !== 0) return false;
    var name = anchor.getAttribute("download") || "download";
    var kept = blobs.get(href);
    if (kept) { send(kept, name); return true; }
    fetch(href).then(function (response) { return response.blob(); })
      .then(function (blob) { send(blob, name); })
      .catch(function () { post({ kind: "download-failed", reason: "unreadable" }); });
    return true;
  }
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (intercept(this)) return;
    return click.apply(this, arguments);
  };
  document.addEventListener("click", function (event) {
    var target = event.target;
    var anchor = target && target.closest ? target.closest("a[download]") : null;
    if (anchor && intercept(anchor)) event.preventDefault();
  }, true);
  function hex(css) {
    var parts = /^rgba?\\(\\s*(\\d+)[ ,]+(\\d+)[ ,]+(\\d+)(?:[ ,/]+([\\d.]+))?\\s*\\)$/.exec(css || "");
    if (!parts || (parts[4] !== undefined && Number(parts[4]) === 0)) return null;
    return "#" + [parts[1], parts[2], parts[3]].map(function (n) { return ("0" + Math.min(255, Number(n)).toString(16)).slice(-2); }).join("");
  }
  function bottomColour() {
    var element = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 1);
    while (element && element.nodeType === 1) {
      var colour = hex(getComputedStyle(element).backgroundColor);
      if (colour) return colour;
      element = element.parentElement;
    }
    return null;
  }
  var lastTheme = "";
  function reportTheme() {
    var root = document.documentElement;
    var theme = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
    var meta = document.querySelector('meta[name="theme-color"]');
    var color = meta ? meta.getAttribute("content") : null;
    var bottom = document.body ? bottomColour() : null;
    var key = theme + "|" + color + "|" + bottom;
    if (key === lastTheme) return;
    lastTheme = key;
    post({ kind: "theme", theme: theme, color: color, bottom: bottom });
  }
  // The page renders after the theme switch, so it is read again once the new screen has painted.
  function soon() { setTimeout(reportTheme, 0); setTimeout(reportTheme, 400); }
  new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  function watchHead() { if (document.head) new MutationObserver(soon).observe(document.head, { childList: true }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { watchHead(); soon(); });
  else { watchHead(); soon(); }
  var lastInsets = "";
  function reportInsets() {
    if (!document.body) return;
    var probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
    document.body.appendChild(probe);
    var style = getComputedStyle(probe);
    var top = parseFloat(style.paddingTop) || 0;
    var bottom = parseFloat(style.paddingBottom) || 0;
    probe.remove();
    var key = top + "|" + bottom;
    if (key === lastInsets) return;
    lastInsets = key;
    post({ kind: "insets", top: top, bottom: bottom });
  }
  window.addEventListener("resize", function () { setTimeout(reportInsets, 50); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reportInsets);
  else reportInsets();
  window.addEventListener("pageshow", function () { lastTheme = ""; lastInsets = ""; soon(); reportInsets(); });
  window.addEventListener("popstate", soon);
  ["pushState", "replaceState"].forEach(function (name) {
    var original = history[name];
    history[name] = function () { var result = original.apply(this, arguments); soon(); return result; };
  });
})();
true;`;
}

const RECORDER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function parseRecorderCommand(message: Record<string, unknown>): RecorderCommand | null {
 const requestId = message.requestId;
 if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)) return null;
 const sessionId = message.sessionId;
 if (message.kind === "recorder.status") return sessionId === undefined ? {kind:"recorder.status", requestId} : typeof sessionId === "string" && RECORDER_UUID.test(sessionId) ? {kind:"recorder.status",requestId,sessionId} : null;
 if (message.kind === "recorder.events") return {kind:"recorder.events", requestId};
 if (message.kind !== "recorder.start" && !(message.kind === "recorder.resume" && message.ticket !== undefined)) return (message.kind === "recorder.pause" || message.kind === "recorder.resume" || message.kind === "recorder.stop") && typeof sessionId === "string" && RECORDER_UUID.test(sessionId) ? {kind:message.kind,requestId,sessionId} : null;
 const scope = message.session;
 if (!scope || typeof scope !== "object") return null;
 const ids = scope as Record<string, unknown>;
 if (["id","tenant_id","branch_id","employee_id","device_id"].some(key => typeof ids[key] !== "string" || !RECORDER_UUID.test(String(ids[key])))) return null;
 function endpoint(value: unknown, scheme: string): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try { const url = new URL(value); return url.protocol === scheme && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
 }
 if (!endpoint(message.upload_url,"https:") || !endpoint(message.stream_url,"wss:") || typeof message.ticket !== "string" || message.ticket.length < 8 || message.ticket.length > 4096 || typeof message.expires_at !== "string" || !Number.isFinite(Date.parse(message.expires_at)) || Date.parse(message.expires_at) <= Date.now()) return null;
 // UUID shape checked above; no unconstrained page fields reach native.
 if (ids.next_sequence !== undefined && (typeof ids.next_sequence !== "number" || !Number.isInteger(ids.next_sequence) || ids.next_sequence < 0 || ids.next_sequence > 1000000)) return null;
 const session: RecorderScope = {...(typeof ids.next_sequence === "number" ? {next_sequence:ids.next_sequence} : {}),id:String(ids.id),tenant_id:String(ids.tenant_id),branch_id:String(ids.branch_id),employee_id:String(ids.employee_id),device_id:String(ids.device_id)};
 if (message.kind === "recorder.resume") return sessionId === session.id ? {kind:"recorder.resume",requestId,sessionId:session.id,session,ticket:message.ticket,expires_at:message.expires_at,upload_url:message.upload_url,stream_url:message.stream_url} : null;
 return {kind:"recorder.start",requestId,session,ticket:message.ticket,expires_at:message.expires_at,upload_url:message.upload_url,stream_url:message.stream_url};
}

const CALLS_REQUEST_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const CALLS_ENTRY_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** Only the shapes below reach native code; anything else is null and ignored. */
function parseCallsCommand(message: Record<string, unknown>): CallsCommand | null {
  const requestId = message.requestId;
  if (typeof requestId !== "string" || !CALLS_REQUEST_ID.test(requestId)) return null;
  switch (message.kind) {
    case "calls.pending":
    case "calls.status":
    case "calls.sims":
    case "calls.sims_changed":
    case "calls.diagnostics":
    case "calls.restart":
      return { kind: message.kind, requestId };
    case "calls.settings": {
      // Each switch is optional; at least one, and nothing but booleans.
      const settings: { incoming?: boolean; whatsapp?: boolean; popup?: boolean } = {};
      for (const key of ["incoming", "whatsapp", "popup"] as const) {
        if (message[key] === undefined) continue;
        if (typeof message[key] !== "boolean") return null;
        settings[key] = message[key];
      }
      return Object.keys(settings).length ? { kind: "calls.settings", requestId, ...settings } : null;
    }
    case "calls.access":
      return message.what === "notifications" || message.what === "overlay" || message.what === "app" || message.what === "recorder" || message.what === "battery" || message.what === "autostart" || message.what === "popup_background"
        ? { kind: "calls.access", requestId, what: message.what } : null;
    case "calls.form":
      return typeof message.on === "boolean" ? { kind: "calls.form", requestId, on: message.on } : null;
    case "alerts.status":
    case "alerts.unregister":
    case "location.check":
      return { kind: message.kind, requestId };
    case "alerts.register": {
      const { url, anonKey, deviceId, secret } = message;
      if (typeof url !== "string" || !/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/?$/.test(url)) return null;
      if (typeof anonKey !== "string" || !/^[A-Za-z0-9._-]{20,1000}$/.test(anonKey)) return null;
      if (typeof deviceId !== "string" || !RECORDER_UUID.test(deviceId)) return null;
      if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return null;
      return { kind: "alerts.register", requestId, url, anonKey, deviceId: deviceId.toLowerCase(), secret };
    }
    case "calls.mark":
      return typeof message.number === "string" && /^\+?[0-9 ()-]{6,25}$/.test(message.number) ? { kind: "calls.mark", requestId, number: message.number } : null;
    case "calls.whatsapp": {
      const { callId, number, store } = message;
      if (typeof callId !== "string" || !RECORDER_UUID.test(callId)) return null;
      if (typeof number !== "string" || !/^\+[1-9][0-9]{7,14}$/.test(number)) return null;
      if (store !== "v1" && store !== "v2") return null;
      return { kind: "calls.whatsapp", requestId, callId: callId.toLowerCase(), number, store };
    }
    case "calls.ack": {
      const ids = message.entryIds;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 || !ids.every((id) => typeof id === "string" && CALLS_ENTRY_ID.test(id))) return null;
      return { kind: "calls.ack", requestId, entryIds: ids as string[] };
    }
    case "calls.dial": {
      const { callId, number, store } = message;
      if (typeof callId !== "string" || !RECORDER_UUID.test(callId)) return null;
      // An international number as the server gives it: + and 8 to 15 digits.
      if (typeof number !== "string" || !/^\+[1-9][0-9]{7,14}$/.test(number)) return null;
      if (store !== "v1" && store !== "v2") return null;
      return { kind: "calls.dial", requestId, callId: callId.toLowerCase(), number, store };
    }
    case "calls.upload": {
      const { entryId, url, mime } = message;
      if (typeof entryId !== "string" || !CALLS_ENTRY_ID.test(entryId)) return null;
      if (typeof mime !== "string" || !CALLS_RECORDING_MIME_TYPES.includes(mime)) return null;
      if (typeof url !== "string" || url.length > 4096) return null;
      let parsed: URL;
      try { parsed = new URL(url); } catch { return null; }
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return null;
      if (!parsed.pathname.startsWith(CALLS_UPLOAD_PATH) || parsed.pathname.length <= CALLS_UPLOAD_PATH.length || parsed.pathname.includes("..")) return null;
      if (!parsed.searchParams.get("token")) return null;
      return { kind: "calls.upload", requestId, entryId, url, mime };
    }
    default:
      return null;
  }
}
