package com.jewelos.mobile.calls

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject

/**
 * "Add interaction": the small card over whatever is on the screen the moment a call ends, like Truecaller's (app 9, owner
 * 2026-12-31). Android draws it itself, so nothing has to load and no internet is needed; pressing it opens JewelOS on that
 * call's form. (Apps 4 to 8 opened a web page in a window here, which took seconds and showed only its title bar.)
 *
 * It needs "Display over other apps". It shows only what the phone knows: the number or the phone's own contact name, and the
 * talk time. It stays until it is pressed or closed, the next call starts, or five minutes have passed; a call without its
 * form waits in JewelOS under To fill in.
 */
object CallOverlay {
  /** `placed`: placed from JewelOS, whose form is already open there. */
  class Ended(val at: Long, val number: String?, val seconds: Int?, val placed: Boolean, /** To find the number in Android's history when it is not known yet. */ val dialledAt: Long? = null)
  private class Card(val view: View, val title: TextView, val detail: TextView, var call: Ended)

  private const val STAYS_MS = 300_000L
  private val main = Handler(Looper.getMainLooper())
  private var card: Card? = null
  private val timeout = Runnable { remove() }

  private fun onMain(work: () -> Unit) { if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post { work() } }

  fun show(context: Context, call: Ended) = onMain { open(context.applicationContext, call) }

  /** What Android wrote about the call a moment later. Nothing when the card was closed meanwhile. */
  fun complete(context: Context, at: Long, number: String, seconds: Int) = onMain {
    card?.takeIf { it.call.at == at }?.let { it.call = Ended(at, number, seconds, it.call.placed); fill(context.applicationContext, it) }
  }

  fun hide() = onMain { remove() }
  /** JewelOS is on the screen with the form of the call it placed: the card has nothing to add. */
  fun hidePlaced() = onMain { if (card?.call?.placed == true) remove() }

  private fun remove() {
    main.removeCallbacks(timeout)
    val shown = card ?: return
    card = null
    try { shown.view.context.getSystemService(WindowManager::class.java)?.removeView(shown.view) } catch (error: Exception) { /* already gone */ }
  }

  private fun fill(context: Context, card: Card) {
    val call = card.call
    card.title.text = call.number?.let { contactName(context, it) ?: it } ?: "Call ended"
    val talk = call.seconds?.takeIf { it > 0 }?.let { if (it >= 60) "${it / 60} min ${it % 60} s" else "$it s" }
    card.detail.text = listOfNotNull(if (call.number == null) "JewelOS" else "JewelOS · Call ended", talk).joinToString(" · ")
  }

  /** The name in the phone's own contacts; null without the permission or the contact. */
  private fun contactName(context: Context, number: String): String? {
    if (!CallDevice.granted(context, android.Manifest.permission.READ_CONTACTS)) return null
    return try {
      context.contentResolver.query(Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)),
        arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0)?.takeIf { name -> name.isNotBlank() } else null }
    } catch (error: Exception) { null }
  }

  @SuppressLint("SetTextI18n")
  private fun open(context: Context, call: Ended) {
    remove()
    val windows = context.getSystemService(WindowManager::class.java) ?: return
    val dp = { value: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), context.resources.displayMetrics).toInt() }
    val label = { size: Float, colour: String, bold: Boolean -> TextView(context).apply {
      setTextColor(Color.parseColor(colour)); setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
      if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
    } }
    val rounded = { colour: String, radius: Int -> GradientDrawable().apply { setColor(Color.parseColor(colour)); setCornerRadius(dp(radius).toFloat()) } }

    val title = label(18f, "#1E293B", true).apply { setSingleLine(true); ellipsize = TextUtils.TruncateAt.END }
    val detail = label(14f, "#5B6A80", false)
    val close = label(20f, "#5B6A80", false).apply {
      text = "\u2715"; setGravity(Gravity.CENTER)
      contentDescription = "Close"
      setOnClickListener { remove() }
    }
    val add = label(17f, "#171615", true).apply {
      text = "Add interaction"; setGravity(Gravity.CENTER)
      background = rounded("#D4AF37", 16)
      setOnClickListener { card?.call?.let { openJewelOS(context, it) }; remove() }
    }
    val words = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL; addView(title); addView(detail) }
    val top = LinearLayout(context).apply {
      setGravity(Gravity.CENTER_VERTICAL)
      addView(words, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      addView(close, LinearLayout.LayoutParams(dp(48), dp(48)))
    }
    val body = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = rounded("#FFFFFF", 22)
      elevation = dp(10).toFloat()
      setPadding(dp(18), dp(10), dp(10), dp(16))
      addView(top)
      addView(add, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(10); rightMargin = dp(8) })
    }
    // Room for the shadow and the edges of the screen.
    val frame = FrameLayout(context).apply {
      setPadding(dp(10), dp(12), dp(10), dp(16)); clipToPadding = false
      addView(body, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }
    @Suppress("DEPRECATION")
    val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
    // Not focusable: the app under it keeps its keyboard and its Back button, and touches beside the card.
    val layout = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, type,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT)
    layout.gravity = Gravity.BOTTOM
    val shown = Card(frame, title, detail, call)
    fill(context, shown)
    try { windows.addView(frame, layout) } catch (error: Exception) { return /* taken away in Android's settings meanwhile */ }
    card = shown
    main.postDelayed(timeout, STAYS_MS)
  }

  /** JewelOS comes to the front and its page asks which call the form is for (`calls.form`). */
  private fun openJewelOS(context: Context, call: Ended) {
    if (!call.placed) CallStore.askForForm(context, call.number ?: call.dialledAt?.let { CallStore.dialledCall(context, it)?.number }, call.at)
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    try { context.startActivity(intent) } catch (error: Exception) { /* the call waits under To fill in */ }
    // Already on the screen under the card: nothing else would tell the page.
    CallsModule.emit(JSONObject().put("kind", "calls.active"))
  }
}
