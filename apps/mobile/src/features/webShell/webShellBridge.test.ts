import { describe, expect, it } from "vitest";
import {
  screenProtectedPath,
  WEB_SHELL_MAX_DOWNLOAD_BYTES,
  WEB_SHELL_MESSAGE_NAMESPACE,
  callsErrorCode,
  incomingWebPath,
  isCallsBridgeAuthorized,
  isCallsCommand,
  isFromWebOrigin,
  parseWebShellMessage,
  safeDownloadName,
  statusBarStyleFor,
  unreadableCallsRequest,
  webShellInjectedScript,
  webShellNavigation,
} from "./webShellBridge";

const ORIGIN = "https://mkjewels-os.vercel.app";
const message = (body: Record<string, unknown>) => JSON.stringify({ ns: WEB_SHELL_MESSAGE_NAMESPACE, ...body });

describe("webShellNavigation", () => {
  it("keeps the web origin in the app", () => {
    expect(webShellNavigation(`${ORIGIN}/tasks?view=today`, ORIGIN)).toBe("allow");
    expect(webShellNavigation(`${ORIGIN}/crm`, ORIGIN)).toBe("allow");
    expect(webShellNavigation("about:blank", ORIGIN)).toBe("allow");
  });

  it("opens other web addresses and phone apps outside", () => {
    expect(webShellNavigation("https://project.supabase.co/storage/v1/object/sign/x?token=t", ORIGIN)).toBe("outside");
    expect(webShellNavigation("https://mkjewels-os.vercel.app.evil.test/", ORIGIN)).toBe("outside");
    expect(webShellNavigation("http://mkjewels-os.vercel.app/", ORIGIN)).toBe("outside");
    expect(webShellNavigation("tel:+919999999999", ORIGIN)).toBe("outside");
    expect(webShellNavigation("mailto:a@b.test", ORIGIN)).toBe("outside");
    expect(webShellNavigation("https://wa.me/919999999999", ORIGIN)).toBe("outside");
  });

  it("blocks schemes that can run or read inside the app frame", () => {
    expect(webShellNavigation("javascript:alert(1)", ORIGIN)).toBe("block");
    expect(webShellNavigation("file:///data/data/com.jewelos.mobile/x", ORIGIN)).toBe("block");
    expect(webShellNavigation("data:text/html,<p>x</p>", ORIGIN)).toBe("block");
    expect(webShellNavigation("blob:https://mkjewels-os.vercel.app/abc", ORIGIN)).toBe("block");
    expect(webShellNavigation("content://media/external/1", ORIGIN)).toBe("block");
    expect(webShellNavigation(`https://user:pass@${ORIGIN.slice(8)}/`, ORIGIN)).toBe("block");
    expect(webShellNavigation("not a url", ORIGIN)).toBe("block");
  });

  it("lets a sub-frame load https or an inert document only", () => {
    expect(webShellNavigation("https://www.youtube.com/embed/x", ORIGIN, false)).toBe("allow");
    expect(webShellNavigation("http://example.test/", ORIGIN, false)).toBe("block");
    expect(webShellNavigation("javascript:alert(1)", ORIGIN, false)).toBe("block");
  });
});

describe("isFromWebOrigin", () => {
  it("accepts only pages on the web origin", () => {
    expect(isFromWebOrigin(`${ORIGIN}/tasks`, ORIGIN)).toBe(true);
    expect(isFromWebOrigin("https://other.test/", ORIGIN)).toBe(false);
    expect(isFromWebOrigin(undefined, ORIGIN)).toBe(false);
    expect(isFromWebOrigin("garbage", ORIGIN)).toBe(false);
  });
});

describe("parseWebShellMessage", () => {
  it("reads the page theme and a valid bar colour", () => {
    expect(parseWebShellMessage(message({ kind: "theme", theme: "dark", color: "#262422", bottom: "#1f1d1b" }))).toEqual({ kind: "theme", theme: "dark", barColour: "#262422", bottomColour: "#1f1d1b" });
    expect(parseWebShellMessage(message({ kind: "theme", theme: "light", color: "red; background:url(x)", bottom: 3 }))).toEqual({ kind: "theme", theme: "light", barColour: null, bottomColour: null });
    expect(parseWebShellMessage(message({ kind: "theme", theme: "purple" }))).toBeNull();
  });

  it("reads a download and cleans its name and type", () => {
    expect(parseWebShellMessage(message({ kind: "download", name: "../../mk-jewels-task-bulk-import.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", base64: "UEsDBA==" })))
      .toEqual({ kind: "download", fileName: "mk-jewels-task-bulk-import.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", base64: "UEsDBA==" });
    expect(parseWebShellMessage(message({ kind: "download", name: "x.csv", mimeType: "text/html; script", base64: "YQ==" })))
      .toMatchObject({ mimeType: "application/octet-stream" });
  });

  it("refuses empty, malformed and oversized downloads", () => {
    expect(parseWebShellMessage(message({ kind: "download", name: "x", base64: "" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "download", name: "x", base64: "not base64!" }))).toBeNull();
    const tooLong = "A".repeat(Math.ceil(WEB_SHELL_MAX_DOWNLOAD_BYTES / 3) * 4 + 4);
    expect(parseWebShellMessage(message({ kind: "download", name: "x", base64: tooLong }))).toBeNull();
  });

  it("ignores anything outside the namespace or not JSON", () => {
    expect(parseWebShellMessage(JSON.stringify({ kind: "theme", theme: "dark" }))).toBeNull();
    expect(parseWebShellMessage(JSON.stringify({ ns: "jewelos-crm-embed/1", kind: "theme", theme: "dark" }))).toBeNull();
    expect(parseWebShellMessage("{")).toBeNull();
    expect(parseWebShellMessage("null")).toBeNull();
    expect(parseWebShellMessage(message({ kind: "eval", code: "x" }))).toBeNull();
  });

  it("reads the page's safe-area insets and refuses nonsense", () => {
    expect(parseWebShellMessage(message({ kind: "insets", top: 36.5, bottom: 24 }))).toEqual({ kind: "insets", top: 36.5, bottom: 24 });
    expect(parseWebShellMessage(message({ kind: "insets", top: 0, bottom: 0 }))).toEqual({ kind: "insets", top: 0, bottom: 0 });
    expect(parseWebShellMessage(message({ kind: "insets", top: -1, bottom: 0 }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "insets", top: "36", bottom: 0 }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "insets", top: 1e9, bottom: 0 }))).toBeNull();
  });

  it("reports a failed download with a known reason", () => {
    expect(parseWebShellMessage(message({ kind: "download-failed", reason: "too-large" }))).toEqual({ kind: "download-failed", reason: "too-large" });
    expect(parseWebShellMessage(message({ kind: "download-failed", reason: "?" }))).toEqual({ kind: "download-failed", reason: "unreadable" });
  });
});

describe("safeDownloadName", () => {
  it("keeps only a plain last path segment", () => {
    expect(safeDownloadName("report.xlsx")).toBe("report.xlsx");
    expect(safeDownloadName("..\\..\\a.csv")).toBe("a.csv");
    expect(safeDownloadName(".hidden")).toBe("hidden");
    expect(safeDownloadName("a<b>:c?.pdf")).toBe("a_b__c_.pdf");
    expect(safeDownloadName("")).toBe("download");
    expect(safeDownloadName(42)).toBe("download");
  });

  it("bounds the length and keeps the extension", () => {
    const name = safeDownloadName(`${"x".repeat(300)}.xlsx`);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".xlsx")).toBe(true);
  });
});

describe("statusBarStyleFor", () => {
  it("uses light icons on the dark web header and dark icons on a light strip", () => {
    expect(statusBarStyleFor("#262422")).toBe("light");
    expect(statusBarStyleFor("#0a0a0a")).toBe("light");
    expect(statusBarStyleFor("#F8FAFC")).toBe("dark");
    expect(statusBarStyleFor("#fff")).toBe("dark");
  });
});

describe("incomingWebPath", () => {
  it("maps the app scheme and web-origin links to a web path", () => {
    expect(incomingWebPath("jewelos://tasks/abc?x=1", ORIGIN)).toBe("/tasks/abc?x=1");
    expect(incomingWebPath("jewelos:///notifications", ORIGIN)).toBe("/notifications");
    expect(incomingWebPath(`${ORIGIN}/tasks/fms?instance=1#top`, ORIGIN)).toBe("/tasks/fms?instance=1#top");
  });

  it("refuses other hosts, credentials and protocol-relative paths", () => {
    expect(incomingWebPath("https://evil.test/tasks", ORIGIN)).toBeNull();
    expect(incomingWebPath("jewelos://user:pw@tasks", ORIGIN)).toBeNull();
    expect(incomingWebPath(`${ORIGIN}//evil.test/x`, ORIGIN)).toBeNull();
    expect(incomingWebPath("nonsense", ORIGIN)).toBeNull();
  });
});

describe("webShellInjectedScript", () => {
  it("is a self-contained script that ends with a value for the WebView", () => {
    const script = webShellInjectedScript();
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain(WEB_SHELL_MESSAGE_NAMESPACE);
    expect(script.trimEnd().endsWith("true;")).toBe(true);
  });
});

describe("Continue as one command (app 1.0.33)", () => {
  const id = "07da35d8-42f2-4330-8395-3cde48910d01"; const scope = { id, tenant_id: id, branch_id: id, employee_id: id, device_id: id };
  const more = { session: scope, ticket: "t".repeat(64), expires_at: "2099-01-01T00:00:00Z", upload_url: "https://rec.example", stream_url: "wss://rec.example" };
  it("takes the upload permission with it, and still works without one", () => {
    expect(parseWebShellMessage(message({ kind: "recorder.resume", requestId: "r", sessionId: id, ...more, words: "x" }))).toEqual({ kind: "recorder.resume", requestId: "r", sessionId: id, ...more });
    expect(parseWebShellMessage(message({ kind: "recorder.resume", requestId: "r", sessionId: id }))).toEqual({ kind: "recorder.resume", requestId: "r", sessionId: id });
  });
  it("refuses a permission for another recording or to an unsafe address", () => {
    for (const bad of [{ session: { ...scope, id: "17da35d8-42f2-4330-8395-3cde48910d01" } }, { upload_url: "http://rec.example" }, { ticket: "short" }, { session: null }]) expect(parseWebShellMessage(message({ kind: "recorder.resume", requestId: "r", sessionId: id, ...more, ...bad }))).toBeNull();
  });
  it("answers what the recorder did, and tells the page that it can", () => {
    expect(parseWebShellMessage(message({ kind: "recorder.events", requestId: "r", extra: 1 }))).toEqual({ kind: "recorder.events", requestId: "r" });
    expect(webShellInjectedScript("a".repeat(64))).toContain("__jewelosRecorderContinue = 1"); expect(webShellInjectedScript()).not.toContain("__jewelosRecorderContinue");
  });
});

describe("screen protection (CRM data protection, 2026-12-15)", () => {
  const origin = "https://mkjewels-os.vercel.app";
  it("protects CRM, CRM V2 and the Client database", () => {
    for (const path of ["/crm", "/crm/", "/crm/master", "/crm/v2/clients/MKV-00012", "/crm/master?q=asha"]) {
      expect(screenProtectedPath(`${origin}${path}`, origin)).toBe(true);
    }
  });
  it("leaves other pages, other sites and broken addresses alone", () => {
    for (const url of [`${origin}/`, `${origin}/tasks`, `${origin}/crmx`, `${origin}/settings?crm=1`, "https://evil.example/crm", "not a url"]) {
      expect(screenProtectedPath(url, origin)).toBe(false);
    }
  });
});

describe("calling bridge (migration 0588)", () => {
  const CALL = "11111111-1111-4111-8111-111111111111";
  const UPLOAD = "https://abc.supabase.co/storage/v1/object/upload/sign/call-recordings/t/main/11111111-1111-4111-8111-111111111111.m4a?token=xyz";
  it("reads a dial for an international number and a CRM", () => {
    expect(parseWebShellMessage(message({ kind: "calls.dial", requestId: "r1", callId: CALL.toUpperCase(), number: "+919820058701", store: "v1" })))
      .toEqual({ kind: "calls.dial", requestId: "r1", callId: CALL, number: "+919820058701", store: "v1" });
  });
  it("refuses a dial without a call, with a local or malformed number, or another store", () => {
    expect(parseWebShellMessage(message({ kind: "calls.dial", requestId: "r1", callId: "x", number: "+919820058701", store: "v1" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.dial", requestId: "r1", callId: CALL, number: "9820058701", store: "v1" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.dial", requestId: "r1", callId: CALL, number: "+91*21#", store: "v1" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.dial", requestId: "r1", callId: CALL, number: "+919820058701", store: "main" }))).toBeNull();
  });
  it("uploads only to a one-time call-recordings address, with an audio type", () => {
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD, mime: "audio/mp4" })))
      .toEqual({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD, mime: "audio/mp4" });
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD.replace("call-recordings", "task-attachments"), mime: "audio/mp4" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD.replace("https:", "http:"), mime: "audio/mp4" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD.replace("?token=xyz", ""), mime: "audio/mp4" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "o-1", url: UPLOAD, mime: "application/pdf" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.upload", requestId: "r2", entryId: "../x", url: UPLOAD, mime: "audio/mp4" }))).toBeNull();
  });
  it("reads pending, status, settings and acknowledgements", () => {
    expect(parseWebShellMessage(message({ kind: "calls.pending", requestId: "r3" }))).toEqual({ kind: "calls.pending", requestId: "r3" });
    expect(parseWebShellMessage(message({ kind: "calls.settings", requestId: "r4", incoming: true }))).toEqual({ kind: "calls.settings", requestId: "r4", incoming: true });
    expect(parseWebShellMessage(message({ kind: "calls.settings", requestId: "r4", incoming: "yes" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.ack", requestId: "r5", entryIds: ["o-1", "i-2"] }))).toEqual({ kind: "calls.ack", requestId: "r5", entryIds: ["o-1", "i-2"] });
    expect(parseWebShellMessage(message({ kind: "calls.ack", requestId: "r5", entryIds: [] }))).toBeNull();
  });
  it("reads app 7's SIM commands (migration 0665)", () => {
    expect(parseWebShellMessage(message({ kind: "calls.form", requestId: "r9", on: true }))).toEqual({ kind: "calls.form", requestId: "r9", on: true });
    expect(parseWebShellMessage(message({ kind: "calls.form", requestId: "r9", on: "yes" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r9", what: "popup_background" }))).toEqual({ kind: "calls.access", requestId: "r9", what: "popup_background" });
    for (const kind of ["calls.sims", "calls.sims_changed", "calls.diagnostics", "calls.restart"]) expect(parseWebShellMessage(message({ kind, requestId: "r8", extra: 1 }))).toEqual({ kind, requestId: "r8" });
    expect(parseWebShellMessage(message({ kind: "calls.sims" }))).toBeNull();
  });
  it("reads app 2's WhatsApp, popup and permission commands (migration 0591)", () => {
    expect(parseWebShellMessage(message({ kind: "calls.settings", requestId: "r7", whatsapp: true, popup: false })))
      .toEqual({ kind: "calls.settings", requestId: "r7", whatsapp: true, popup: false });
    expect(parseWebShellMessage(message({ kind: "calls.settings", requestId: "r7" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.settings", requestId: "r7", popup: 1 }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r8", what: "overlay" }))).toEqual({ kind: "calls.access", requestId: "r8", what: "overlay" });
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r8", what: "settings" }))).toBeNull();
    // App 3 (migration 0594): the app's own settings, for a permission refused for good.
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r8", what: "app" }))).toEqual({ kind: "calls.access", requestId: "r8", what: "app" });
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r8", what: "recorder" }))).toEqual({ kind: "calls.access", requestId: "r8", what: "recorder" });
    expect(parseWebShellMessage(message({ kind: "calls.mark", requestId: "r9", number: "+91 98200 58701" }))).toEqual({ kind: "calls.mark", requestId: "r9", number: "+91 98200 58701" });
    expect(parseWebShellMessage(message({ kind: "calls.mark", requestId: "r9", number: "javascript:x" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "calls.whatsapp", requestId: "r10", callId: CALL, number: "+919820058701", store: "v1" })))
      .toEqual({ kind: "calls.whatsapp", requestId: "r10", callId: CALL, number: "+919820058701", store: "v1" });
    expect(parseWebShellMessage(message({ kind: "calls.whatsapp", requestId: "r10", callId: CALL, number: "https://evil.example", store: "v1" }))).toBeNull();
  });
  it("reads app 4's phone alerts commands (migration 0600)", () => {
    const register = { kind: "alerts.register", requestId: "r11", url: "https://abc.supabase.co", anonKey: "eyJhbGciOiJIUzI1NiJ9.e30.sig_part", deviceId: CALL, secret: "a".repeat(64) };
    expect(parseWebShellMessage(message(register))).toEqual({ ...register, deviceId: CALL });
    expect(parseWebShellMessage(message({ ...register, url: "http://abc.supabase.co" }))).toBeNull();
    expect(parseWebShellMessage(message({ ...register, url: "https://abc.supabase.co/rest/v1" }))).toBeNull();
    expect(parseWebShellMessage(message({ ...register, secret: "short" }))).toBeNull();
    expect(parseWebShellMessage(message({ ...register, anonKey: "bad key with spaces" }))).toBeNull();
    expect(parseWebShellMessage(message({ kind: "alerts.status", requestId: "r12" }))).toEqual({ kind: "alerts.status", requestId: "r12" });
    expect(parseWebShellMessage(message({ kind: "alerts.unregister", requestId: "r13" }))).toEqual({ kind: "alerts.unregister", requestId: "r13" });
    // App 5 (0620): nothing from the page but the question itself.
    expect(parseWebShellMessage(message({ kind: "location.check", requestId: "r15", mock: false }))).toEqual({ kind: "location.check", requestId: "r15" });
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r14", what: "battery" }))).toEqual({ kind: "calls.access", requestId: "r14", what: "battery" });
    // App 6 (0657): the phone maker's own background list.
    expect(parseWebShellMessage(message({ kind: "calls.access", requestId: "r16", what: "autostart" }))).toEqual({ kind: "calls.access", requestId: "r16", what: "autostart" });
  });
  it("needs the calling nonce, not the recorder's", () => {
    const nonce = "c".repeat(64);
    const raw = message({ kind: "calls.pending", requestId: "r6", bridgeNonce: nonce });
    expect(isCallsBridgeAuthorized(raw, nonce)).toBe(true);
    expect(isCallsBridgeAuthorized(raw, "d".repeat(64))).toBe(false);
    expect(isCallsBridgeAuthorized(raw, null)).toBe(false);
  });
  it("tells the page about the calling bridge only with a valid nonce", () => {
    expect(webShellInjectedScript(undefined, "e".repeat(64))).toContain("__jewelosCallsVersion = 9");
    expect(webShellInjectedScript(undefined, "not-a-nonce")).not.toContain("__jewelosCallsBridgeNonce");
  });
});

describe("every calls request is answered (app 8)", () => {
  it("passes on every kind the parser takes, so none is dropped without an answer", () => {
    // App 7's screen had its own list, without calls.sims: the page waited 20 seconds and said the phone did not answer.
    for (const kind of ["calls.pending", "calls.status", "calls.sims", "calls.sims_changed", "calls.diagnostics", "calls.restart", "alerts.status", "alerts.unregister", "location.check"]) {
      const parsed = parseWebShellMessage(message({ kind, requestId: "q1" }));
      expect(parsed && isCallsCommand(parsed), kind).toBe(true);
    }
    expect(isCallsCommand({ kind: "download-failed", reason: "unreadable" })).toBe(false);
  });

  it("knows a request it cannot read, to refuse it", () => {
    expect(unreadableCallsRequest(message({ kind: "calls.from_a_newer_page", requestId: "q2" }))).toBe("q2");
    expect(unreadableCallsRequest(message({ kind: "calls.settings", requestId: "q3", incoming: "yes" }))).toBe("q3");
    expect(unreadableCallsRequest(message({ kind: "theme", requestId: "q4" }))).toBeNull();
    expect(unreadableCallsRequest(message({ kind: "calls.status", requestId: "<script>" }))).toBeNull();
    expect(unreadableCallsRequest("not json")).toBeNull();
  });

  it("names a failure with one of its own codes only", () => {
    expect(callsErrorCode(new Error("activity_required"))).toBe("activity_required");
    expect(callsErrorCode(new Error("java.lang.IllegalStateException: +91 98200 58701"))).toBe("command_rejected");
    expect(callsErrorCode("no_dialer")).toBe("command_rejected");
  });
});
