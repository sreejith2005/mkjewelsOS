package com.jewelos.mobile.calls

import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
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
  private val ALLOWED = setOf("calls.pending", "calls.status", "calls.ack", "calls.upload", "calls.mark",
    // Under the rule "By official number" the page asks for the SIMs before it takes any call (app 9: before, the card never
    // got an answer and found nothing to fill in). The card asks Android for nothing: without the permission it is refused.
    "calls.sims")
  private val REQUEST_ID = Regex("^[a-zA-Z0-9_-]{1,100}$")
  private val ENTRY_ID = Regex("^[A-Za-z0-9_-]{1,100}$")
  private const val UPLOAD_PATH = "/storage/v1/object/upload/sign/call-recordings/"
  private val MIME_TYPES = setOf("audio/mpeg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/amr", "audio/3gpp", "audio/ogg", "audio/opus", "audio/wav", "audio/x-wav", "audio/webm")

  /** A one-time recording upload address, as webShellBridge.ts checks it. */
  private fun uploadUrl(raw: String): Boolean {
    if (raw.length > 4096) return false
    val url = runCatching { Uri.parse(raw) }.getOrNull() ?: return false
    val path = url.path ?: return false
    return url.scheme == "https" && url.userInfo == null && url.fragment == null && path.startsWith(UPLOAD_PATH) && path.length > UPLOAD_PATH.length
      && !path.contains("..") && !url.getQueryParameter("token").isNullOrEmpty()
  }

  /**
   * True when the card opens, or JewelOS is on the screen and opens its own sheet. `overJewelOS`: the card opens there too;
   * the page then leaves the form to it (`calls.form`).
   */
  fun show(context: Context, overJewelOS: Boolean = false): Boolean {
    if (CallStore.webOrigin(context) == null) return false
    if (!overJewelOS && appOnScreen()) return true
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
    @JavascriptInterface fun version(): Int = CallSync.APP_VERSION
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

/** The floating card: most of the screen from the bottom, over whatever was there. */
class CallSheetActivity : Activity() {
  private var web: WebView? = null

  @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val origin = CallStore.webOrigin(this)
    if (origin == null) { finish(); return }
    val dp = { value: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt() }
    val label = { words: String, size: Float, colour: String -> TextView(this).apply { text = words; setTextColor(Color.parseColor(colour)); setTextSize(TypedValue.COMPLEX_UNIT_SP, size) } }

    val title = label("JewelOS · After the call", 16f, "#1E293B").apply {
      setTypeface(typeface, Typeface.BOLD)
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }
    val close = label("Close", 15f, "#7A5A06").apply {
      gravity = Gravity.CENTER
      minWidth = dp(64); minHeight = dp(48)
      contentDescription = "Close the after-call form"
      setOnClickListener { finish() }
    }
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(20), dp(4), dp(8), dp(4))
      addView(title); addView(close)
    }
    // Shown until the form is there, and when it cannot be reached.
    val words = label("Opening the call form…", 15f, "#5B6A80").apply { gravity = Gravity.CENTER; setPadding(dp(24), dp(16), dp(24), dp(16)) }
    val spinner = ProgressBar(this)
    val again = label("Try again", 16f, "#7A5A06").apply { gravity = Gravity.CENTER; minWidth = dp(120); minHeight = dp(48); visibility = View.GONE }
    val waiting = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.WHITE)
      val wrap = { LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT) }
      addView(spinner, wrap()); addView(words, wrap()); addView(again, wrap())
    }

    val nonce = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 255) }
    val view = WebView(this)
    view.settings.javaScriptEnabled = true
    view.settings.domStorageEnabled = true
    view.settings.userAgentString = view.settings.userAgentString + " JewelOSApp/1 JewelOSOverlay/1"
    var failed = false
    view.setWebViewClient(object : WebViewClient() {
      // Only the JewelOS origin loads in this card. A WhatsApp message to the client opens WhatsApp; any other address is refused.
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (CallOverlay.sameOrigin(request.url.toString(), origin)) return false
        if (request.isForMainFrame && request.url.scheme == "https" && request.url.host == "wa.me") {
          try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (error: Exception) { /* no WhatsApp on this phone */ }
        }
        return true
      }
      override fun onPageFinished(view: WebView, url: String?) { if (!failed) waiting.visibility = View.GONE }
      override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (!request.isForMainFrame) return
        failed = true
        words.text = "JewelOS could not be reached. The call is kept and waits in Calls under To fill in."
        spinner.visibility = View.GONE; again.visibility = View.VISIBLE; waiting.visibility = View.VISIBLE
      }
    })
    again.setOnClickListener {
      failed = false
      words.text = "Opening the call form…"
      spinner.visibility = View.VISIBLE; again.visibility = View.GONE
      view.loadUrl("$origin/calls/sheet")
    }
    view.addJavascriptInterface(CallOverlay.Bridge(view, origin, nonce, CallsCommands(applicationContext) { null }), "JewelOSOverlay")

    val body = FrameLayout(this).apply {
      val fill = { FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT) }
      addView(view, fill()); addView(waiting, fill())
    }
    setContentView(LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = GradientDrawable().apply { setColor(Color.WHITE); setCornerRadius(dp(24).toFloat()) }
      clipToOutline = true
      addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
      addView(body, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    })
    // After setContentView, never before: making the content of a dialog window sets its size back to "as small as the
    // content", which left only the title bar of this card on the screen (owner's picture, 31 December 2026).
    window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, (resources.displayMetrics.heightPixels * 0.88).toInt())
    window.setGravity(Gravity.BOTTOM)
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    // A touch beside the card must not throw away what was typed: Close or Back closes it.
    setFinishOnTouchOutside(false)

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
