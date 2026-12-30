package com.jewelos.mobile.calls

import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.security.SecureRandom

/**
 * The after-call form over whatever is on the screen (app 4, owner 2026-12-22, like Runo's and Truecaller's): when a
 * call with a client ends and JewelOS is not on the screen, a floating card with the JewelOS page /calls/sheet opens
 * over the home screen or the dialler (CallSheetActivity: its own small task, kept out of recent apps, so JewelOS
 * itself stays where it was). The page is the same signed-in web app (the WebView shares the app's storage), so the
 * person fills in and saves the call's form without opening JewelOS. "Display over other apps" lets it open from the
 * background.
 *
 * The page talks to the phone through `JewelOSOverlay` with a nonce made for this window. Only the calls commands
 * the sheet needs are answered (pending, status, ack, upload, mark), and only for a page on the JewelOS origin;
 * the window loads nothing else.
 */
object CallOverlay {
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var current: CallSheetActivity? = null
  private val ALLOWED = setOf("calls.pending", "calls.status", "calls.ack", "calls.upload", "calls.mark")
  private val REQUEST_ID = Regex("^[a-zA-Z0-9_-]{1,100}$")
  private val ENTRY_ID = Regex("^[A-Za-z0-9_-]{1,100}$")
  private const val UPLOAD_PATH = "/storage/v1/object/upload/sign/call-recordings/"
  private val MIME_TYPES = setOf("audio/mpeg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/amr", "audio/3gpp", "audio/ogg", "audio/opus", "audio/wav", "audio/x-wav", "audio/webm")
  const val VERSION = 4

  /** A one-time recording upload address, as webShellBridge.ts checks it. */
  private fun uploadUrl(raw: String): Boolean {
    if (raw.length > 4096) return false
    val url = runCatching { Uri.parse(raw) }.getOrNull() ?: return false
    val path = url.path ?: return false
    return url.scheme == "https" && url.userInfo == null && url.fragment == null && path.startsWith(UPLOAD_PATH) && path.length > UPLOAD_PATH.length
      && !path.contains("..") && !url.getQueryParameter("token").isNullOrEmpty()
  }

  /** True when the card opens (or JewelOS is already on the screen and opens its own sheet). */
  fun show(context: Context): Boolean {
    if (CallStore.webOrigin(context) == null) return false
    if (appOnScreen()) return true
    val intent = Intent(context, CallSheetActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
    return try { context.startActivity(intent); true } catch (error: Exception) { false }
  }

  fun hide() { main.post { current?.finish() } }

  private fun appOnScreen(): Boolean {
    val info = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(info)
    return info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND && current == null
  }

  fun sameOrigin(url: String?, origin: String): Boolean {
    if (url == null) return false
    val a = Uri.parse(url); val b = Uri.parse(origin)
    return a.scheme == "https" && a.scheme == b.scheme && a.host == b.host && a.port == b.port
  }

  internal fun attach(activity: CallSheetActivity?) { current = activity }

  internal fun dispatch(view: WebView, value: JSONObject) {
    view.evaluateJavascript("window.dispatchEvent(new CustomEvent(\"jewelos-calls\", {detail: $value})); true;", null)
  }

  internal class Bridge(private val view: WebView, private val origin: String, private val nonce: String, private val commands: CallsCommands) {
    @JavascriptInterface fun nonce(): String = nonce
    @JavascriptInterface fun version(): Int = VERSION
    @JavascriptInterface fun close() { hide() }

    @JavascriptInterface fun postMessage(raw: String) {
      main.post {
        // The page on the screen must still be the JewelOS origin.
        if (!sameOrigin(view.url, origin)) return@post
        val command = runCatching { JSONObject(raw) }.getOrNull() ?: return@post
        val requestId = command.optString("requestId")
        if (command.optString("ns") != "jewelos-shell/1" || command.optString("bridgeNonce") != nonce || !REQUEST_ID.matches(requestId)) return@post
        // The web origin is told by the app itself, never by a page.
        command.remove("shellOrigin")
        command.remove("shellPermissions")
        val kind = command.optString("kind")
        if (kind !in ALLOWED || !valid(command, kind)) {
          dispatch(view, JSONObject().put("kind", "calls.reply").put("requestId", requestId).put("ok", false).put("error", "command_rejected"))
          return@post
        }
        Thread {
          val reply = try {
            JSONObject().put("kind", "calls.reply").put("requestId", requestId).put("ok", true).put("data", commands.run(command))
          } catch (error: Exception) {
            JSONObject().put("kind", "calls.reply").put("requestId", requestId).put("ok", false).put("error", CallsCommands.errorCode(error))
          }
          main.post { dispatch(view, reply) }
        }.start()
      }
    }

    /** The same shapes webShellBridge.ts accepts from the app's page. */
    private fun valid(command: JSONObject, kind: String): Boolean = when (kind) {
      "calls.ack" -> command.optJSONArray("entryIds")?.let { ids -> ids.length() in 1..100 && (0 until ids.length()).all { ENTRY_ID.matches(ids.optString(it)) } } == true
      "calls.upload" -> ENTRY_ID.matches(command.optString("entryId")) && command.optString("mime") in MIME_TYPES && uploadUrl(command.optString("url"))
      "calls.mark" -> Regex("^\\+?[0-9 ()-]{6,25}$").matches(command.optString("number"))
      else -> true
    }
  }
}

/** The floating card: the bottom four fifths of the screen, over whatever was there. */
class CallSheetActivity : Activity() {
  private var web: WebView? = null

  @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val origin = CallStore.webOrigin(this)
    if (origin == null) { finish(); return }
    val dp = { value: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt() }
    window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, (resources.displayMetrics.heightPixels * 0.8).toInt())
    window.setGravity(Gravity.BOTTOM)
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)

    val title = TextView(this).apply {
      text = "JewelOS · After the call"
      setTextColor(Color.parseColor("#1E293B"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }
    val close = TextView(this).apply {
      text = "Close"
      setTextColor(Color.parseColor("#B8860B"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      setPadding(dp(16), dp(10), dp(4), dp(10))
      contentDescription = "Close the after-call form"
      setOnClickListener { finish() }
    }
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(Color.parseColor("#F8FAFC"))
      setPadding(dp(16), dp(4), dp(12), dp(4))
      addView(title); addView(close)
    }
    val nonce = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 255) }
    val view = WebView(this)
    view.settings.javaScriptEnabled = true
    view.settings.domStorageEnabled = true
    view.settings.userAgentString = view.settings.userAgentString + " JewelOSApp/1 JewelOSOverlay/1"
    view.setWebViewClient(object : WebViewClient() {
      // Only the JewelOS origin loads in this card; any other address is refused.
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = !CallOverlay.sameOrigin(request.url.toString(), origin)
    })
    view.addJavascriptInterface(CallOverlay.Bridge(view, origin, nonce, CallsCommands(applicationContext) { null }), "JewelOSOverlay")
    setContentView(LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.WHITE)
      addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
      addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    })
    web = view
    CallOverlay.attach(this)
    CallsModule.overlayEmitter = { value -> runOnUiThread { web?.let { CallOverlay.dispatch(it, value) } } }
    view.loadUrl("$origin/calls/sheet")
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // Another call ended while the card was open: the page reads the calls again.
    web?.let { CallOverlay.dispatch(it, JSONObject().put("kind", "calls.changed")) }
  }

  override fun onDestroy() {
    CallOverlay.attach(null)
    CallsModule.overlayEmitter = null
    web?.destroy()
    web = null
    super.onDestroy()
  }
}
