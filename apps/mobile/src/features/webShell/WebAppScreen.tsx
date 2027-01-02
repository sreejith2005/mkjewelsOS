/**
 * The whole app: the JewelOS web app, full screen, in one WebView. See ./webShellBridge.ts for
 * the rules (navigation allowlist, accepted messages) and why the app holds no session.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, BackHandler, Keyboard, KeyboardAvoidingView, Linking, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";
import type { ShouldStartLoadRequest, WebViewOpenWindowEvent } from "react-native-webview/lib/WebViewTypes";
import { env } from "@/config/env";
import { errorText, log } from "@/lib/log";
import { NetworkBanner } from "@/lib/NetworkBanner";
import { useAppTheme, useTheme } from "@/theme/ThemeProvider";
import { ErrorState, LoadingState } from "@/ui/states";
import { callsBridgeToken, sendCallsCommand, subscribeCalls } from "./nativeCalls";
import { recorderBridgeToken, sendRecorderCommand, subscribeRecorder } from "./nativeRecorder";
import { saveWebDownload } from "./saveDownload";
import { protectScreenFor } from "./screenProtection";
import {
  WEB_SHELL_USER_AGENT_TOKEN,
  callsErrorCode,
  callsRefusal,
  incomingWebPath,
  isCallsBridgeAuthorized,
  isCallsCommand,
  isFromWebOrigin,
  isRecorderBridgeAuthorized,
  parseWebShellMessage,
  statusBarStyleFor,
  unreadableCallsRequest,
  webShellInjectedScript,
  webShellNavigation,
} from "./webShellBridge";

type LoadState = "loading" | "ready" | "error";

function openOutside(url: string) {
  void Linking.openURL(url).catch((error: unknown) => log.error("navigation", "could not open a link outside the app", error));
}

function WebApp({ origin }: { origin: string }) {
  const insets = useSafeAreaInsets();
  const theme = useAppTheme();
  const { setTheme } = useTheme();
  const webView = useRef<WebView>(null);
  const currentPage = useRef(origin);
  const emitRecorder = useCallback((raw: string) => {
    if (!isFromWebOrigin(currentPage.current, origin)) return;
    // Native emits only status, bounded metrics and fixed error codes; never credentials/audio.
    webView.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent("jewelos-recorder", {detail: ${raw}})); true;`);
  }, [origin]);
  useEffect(() => subscribeRecorder(emitRecorder), [emitRecorder]);
  const emitCalls = useCallback((raw: string) => {
    if (!isFromWebOrigin(currentPage.current, origin)) return;
    // Native emits replies, call entries the page asked for and fixed event kinds; never credentials.
    webView.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent("jewelos-calls", {detail: ${raw}})); true;`);
  }, [origin]);
  useEffect(() => subscribeCalls(emitCalls), [emitCalls]);
  // Back from one of Android's questions or settings (app 8): the page looks again at what is allowed. A question lies over
  // the app without hiding the page, so the page alone cannot tell.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") emitCalls(JSON.stringify({ kind: "calls.active" })); });
    return () => subscription.remove();
  }, [emitCalls]);
  const canGoBack = useRef(false);
  const [startUrl, setStartUrl] = useState(`${origin}/`);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [topColour, setTopColour] = useState<string | null>(null);
  const [bottomColour, setBottomColour] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // Whether the page pads for the status and gesture bars itself (it does wherever the WebView
  // reports safe-area insets). Until the page says, the app pads, so nothing starts under a bar.
  const [pageInsets, setPageInsets] = useState<{ top: boolean; bottom: boolean }>({ top: false, bottom: false });
  const [recorderNonce, setRecorderNonce] = useState<string | null | undefined>(undefined);
  const [callsNonce, setCallsNonce] = useState<string | null | undefined>(undefined);
  useEffect(() => { let active = true; void recorderBridgeToken().then(token => { if (active) setRecorderNonce(token); }); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; void callsBridgeToken().then(token => { if (active) setCallsNonce(token); }); return () => { active = false; }; }, []);
  const injectedScript = useMemo(() => webShellInjectedScript(recorderNonce ?? undefined, callsNonce ?? undefined), [recorderNonce, callsNonce]);

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboardOpen(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const open = useCallback((path: string) => {
    const url = `${origin}${path}`;
    if (loadState === "ready" && webView.current) webView.current.injectJavaScript(`window.location.assign(${JSON.stringify(url)}); true;`);
    else setStartUrl(url);
  }, [loadState, origin]);

  // A jewelos:// link or a link to the web origin opens that page inside the app.
  useEffect(() => {
    void Linking.getInitialURL().then((url) => {
      const path = url ? incomingWebPath(url, origin) : null;
      if (path) setStartUrl(`${origin}${path}`);
    });
  }, [origin]);
  useEffect(() => {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      const path = incomingWebPath(url, origin);
      if (path) open(path);
    });
    return () => subscription.remove();
  }, [open, origin]);

  // Android back walks the page's history first; on the first page it leaves the app as usual.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack.current || !webView.current) return false;
      webView.current.goBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const onShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    const decision = webShellNavigation(request.url, origin, request.isTopFrame);
    if (decision === "allow") return true;
    if (decision === "outside") openOutside(request.url);
    else log.warn("navigation", "blocked a WebView navigation");
    return false;
  }, [origin]);

  // window.open (signed file links, external pages): the app never opens a second WebView.
  const onOpenWindow = useCallback((event: WebViewOpenWindowEvent) => {
    const { targetUrl } = event.nativeEvent;
    const decision = webShellNavigation(targetUrl, origin);
    if (decision === "outside") openOutside(targetUrl);
    else if (decision === "allow") webView.current?.injectJavaScript(`window.location.assign(${JSON.stringify(targetUrl)}); true;`);
    else log.warn("navigation", "blocked a WebView window");
  }, [origin]);

  const onNavigationStateChange = useCallback((state: WebViewNavigation) => {
    currentPage.current = state.url;
    protectScreenFor(state.url, origin);
    canGoBack.current = state.canGoBack;
  }, [origin]);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    if (!isFromWebOrigin(event.nativeEvent.url, origin)) {
      log.warn("navigation", "ignored a WebView message from outside the web origin");
      return;
    }
    const message = parseWebShellMessage(event.nativeEvent.data);
    if (!message) {
      const requestId = unreadableCallsRequest(event.nativeEvent.data);
      if (requestId && isCallsBridgeAuthorized(event.nativeEvent.data, callsNonce ?? null)) emitCalls(callsRefusal(requestId, "command_rejected"));
      return;
    }
    if (isCallsCommand(message)) {
      if (!isCallsBridgeAuthorized(event.nativeEvent.data, callsNonce ?? null)) { log.warn("navigation", "ignored a calls request without this app's token"); return; }
      void sendCallsCommand(message).then(emitCalls).catch((error: unknown) => emitCalls(callsRefusal(message.requestId, callsErrorCode(error))));
      return;
    }
    switch (message.kind) {
      case "recorder.start":
      case "recorder.pause":
      case "recorder.resume":
      case "recorder.stop":
      case "recorder.status":
      case "recorder.events":
        if (!isRecorderBridgeAuthorized(event.nativeEvent.data, recorderNonce ?? null)) return;
        void sendRecorderCommand(message).then(raw => { if (raw) emitRecorder(raw); }).catch((error: unknown) => {
          const code = error instanceof Error && ["permission_denied","unsupported_device","activity_required","recorder_unavailable"].includes(error.message) ? error.message : "command_rejected";
          emitRecorder(JSON.stringify({kind:"recorder.error",requestId:message.requestId,state:"needs_attention",error:code}));
        });
        return;
      case "theme":
        setTheme(message.theme);
        setTopColour(message.barColour);
        setBottomColour(message.bottomColour);
        return;
      case "insets":
        setPageInsets({ top: message.top > 0, bottom: message.bottom > 0 });
        return;
      case "download":
        void saveWebDownload(message).catch((error: unknown) => {
          log.error("navigation", "could not save a downloaded file", error);
          Alert.alert("Download failed", errorText(error));
        });
        return;
      case "download-failed":
        Alert.alert("Download failed", message.reason === "too-large" ? "This file is too large to save from the app. Download it from JewelOS on a computer." : "The file could not be read. Try again.");
        return;
      // A kind the screen does not handle fails the type check here.
      default: message satisfies never;
    }
  }, [origin, setTheme, emitRecorder, recorderNonce, emitCalls, callsNonce]);

  const reload = useCallback(() => {
    setLoadState("loading");
    setAttempt((value) => value + 1);
  }, []);

  if (loadState === "error") {
    return (
      <View style={[styles.fill, { backgroundColor: theme.colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <StatusBar style={statusBarStyleFor(theme.colors.background)} />
        <ErrorState
          message="JewelOS could not be reached. Check your internet connection and try again."
          onRetry={reload}
          title="No connection"
        />
      </View>
    );
  }

  const top = topColour ?? theme.colors.background;
  const bottom = bottomColour ?? theme.colors.background;
  // The app draws edge to edge, so Android may not shrink it for the keyboard. The avoiding view
  // pads by the measured overlap only, which is zero where the system already made room; the
  // gesture-bar strip goes while the keyboard covers it.
  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, { backgroundColor: top, paddingTop: pageInsets.top ? 0 : insets.top }]}>
      <StatusBar style={statusBarStyleFor(top)} />
      {recorderNonce !== undefined && callsNonce !== undefined ? <WebView
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsBackForwardNavigationGestures={false}
        applicationNameForUserAgent={WEB_SHELL_USER_AGENT_TOKEN}
        cacheEnabled
        domStorageEnabled
        // Attendance check-in reads the position through the page (migration 0587); Android asks the person first.
        geolocationEnabled
        injectedJavaScriptBeforeContentLoaded={injectedScript}
        javaScriptCanOpenWindowsAutomatically
        key={attempt}
        mixedContentMode="never"
        onError={() => setLoadState("error")}
        onHttpError={(event) => { if (event.nativeEvent.statusCode >= 500) setLoadState("error"); }}
        onLoadEnd={() => setLoadState((state) => (state === "loading" ? "ready" : state))}
        onMessage={onMessage}
        onNavigationStateChange={onNavigationStateChange}
        onOpenWindow={onOpenWindow}
        // Android stopped the page's renderer (low memory): start the page again.
        onRenderProcessGone={() => { log.warn("navigation", "the WebView renderer stopped; reloading"); reload(); }}
        onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
        originWhitelist={["https://*", "http://*", "about:*", "tel:*", "mailto:*", "sms:*", "smsto:*", "whatsapp:*", "geo:*", "intent:*", "upi:*"]}
        overScrollMode="content"
        ref={webView}
        setBuiltInZoomControls={false}
        setSupportMultipleWindows
        source={{ uri: startUrl }}
        style={[styles.fill, { backgroundColor: bottom }]}
        textZoom={100}
        thirdPartyCookiesEnabled={false}
        webviewDebuggingEnabled={__DEV__}
      /> : null}
      <View style={{ height: keyboardOpen || pageInsets.bottom ? 0 : insets.bottom, backgroundColor: bottom }} />
      {/* Floats just below the status bar so it never moves the page. */}
      <View pointerEvents="none" style={[styles.banner, { top: insets.top }]}><NetworkBanner /></View>
      {loadState === "loading" ? (
        <View style={[StyleSheet.absoluteFill, styles.overlay, { backgroundColor: theme.colors.background, paddingTop: insets.top }]}>
          <LoadingState label="Opening JewelOS..." />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

/** The app's only screen. */
export function WebAppScreen() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const origin = env.jewelosWebOrigin;
  if (!origin) {
    return (
      <View style={[styles.fill, { backgroundColor: theme.colors.background, paddingTop: insets.top }]}>
        <ErrorState
          message="This build of JewelOS has no web address. Ask your administrator for an updated app."
          title="JewelOS not configured"
        />
      </View>
    );
  }
  return <WebApp origin={origin} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { justifyContent: "center" },
  banner: { position: "absolute", left: 0, right: 0 },
});
