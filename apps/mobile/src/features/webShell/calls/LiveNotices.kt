package com.jewelos.mobile.calls

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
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
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject

/**
 * Live sale alerts on the phone: one notice for each running chat, never a pile. A new alert of the same chat rings again and raises
 * the number; better advice changes the words without a sound; a chat that somebody is going to, or whose alert was taken back, leaves.
 */
object LiveNotices {
  private const val STAYS_MS = 15 * 60_000L
  private fun prefs(context: Context) = context.getSharedPreferences("jewelos_live", Context.MODE_PRIVATE)

  /** What the phone must do about one chat. Kept apart from Android, so that it can be tested. */
  enum class Step { RING, CHANGE, NOTHING }
  fun step(known: JSONObject?, rev: Long, words: String): Step = when {
    known == null || rev > known.optLong("rev") -> Step.RING
    words != known.optString("words") -> Step.CHANGE
    else -> Step.NOTHING
  }

  /** Shows what JewelOS says now, and answers which chats rang. */
  fun update(context: Context, chats: JSONArray): List<String> {
    val before = runCatching { JSONObject(prefs(context).getString("chats", "{}")!!) }.getOrDefault(JSONObject())
    val manager = context.getSystemService(NotificationManager::class.java) ?: return emptyList()
    val now = JSONObject(); val rang = ArrayList<String>()
    for (i in 0 until chats.length()) {
      val chat = chats.optJSONObject(i) ?: continue
      val id = chat.optString("id").takeIf { Regex("^[0-9a-f-]{36}$").matches(it) } ?: continue
      val rev = chat.optLong("rev"); val words = chat.optString("title") + chat.optString("text") + chat.optJSONArray("lines")
      when (step(before.optJSONObject(id), rev, words)) {
        Step.RING -> { manager.notify(id, NOTE, note(context, id, chat, true)); rang.add(id); SaleCard.show(context, id, chat) }
        // Not when the person wiped it away.
        Step.CHANGE -> if (manager.activeNotifications.any { it.tag == id }) { manager.notify(id, NOTE, note(context, id, chat, false)); SaleCard.change(id, chat) }
        Step.NOTHING -> {}
      }
      now.put(id, JSONObject().put("rev", rev).put("words", words))
    }
    for (id in before.keys()) if (!now.has(id)) { manager.cancel(id, NOTE); SaleCard.hide(id) }
    prefs(context).edit().putString("chats", now.toString()).apply()
    return rang
  }

  fun clear(context: Context) { update(context, JSONArray()) }

  fun open(context: Context, id: String): Intent = Intent(Intent.ACTION_VIEW, Uri.parse("jewelos://sales-recording/live/$id")).setPackage(context.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
  fun going(context: Context, id: String): Intent = Intent(context, AlertsReceiver::class.java).setAction(AlertsReceiver.ACTION_GOING).setData(Uri.parse("jewelos-going:$id"))
    .putExtra("key", Alerts.installationId(context)) // The receiver also hears Android's own broadcasts, so it takes only ours.

  private fun note(context: Context, id: String, chat: JSONObject, ring: Boolean): Notification {
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val tap = PendingIntent.getActivity(context, id.hashCode(), open(context, id), flags)
    val go = PendingIntent.getBroadcast(context, id.hashCode(), going(context, id), flags)
    val lines = chat.optJSONArray("lines") ?: JSONArray()
    val text = chat.optString("text")
    val locked = chat.optString("lock_title").takeIf { it.isNotBlank() && it != "null" }
    return Alerts.builder(context, Alerts.LIVE_CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle(chat.optString("title")).setContentText(if (lines.length() > 0) lines.optString(0) else text)
      .setStyle(if (lines.length() > 0) Notification.InboxStyle().setSummaryText(text).also { style -> for (i in 0 until minOf(lines.length(), 6)) style.addLine(lines.optString(i)) } else Notification.BigTextStyle().bigText(text))
      .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(!ring).setCategory(Notification.CATEGORY_MESSAGE).setNumber(chat.optInt("count"))
      .addAction(Notification.Action.Builder(null, "I'm going", go).build()).addAction(Notification.Action.Builder(null, "Open", tap).build())
      .apply {
        // A locked phone says what it is and with whom, not the client's name or words.
        if (locked == null) setVisibility(Notification.VISIBILITY_PUBLIC) else {
          setVisibility(Notification.VISIBILITY_PRIVATE)
          setPublicVersion(Alerts.builder(context, Alerts.LIVE_CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle(locked).setContentText(chat.optString("lock_text")).build())
        }
        if (Build.VERSION.SDK_INT >= 26) setTimeoutAfter(STAYS_MS)
      }.build()
  }
  private const val NOTE = 6100
}

/** The same words in a small window over other apps, for those who allowed "Display over other apps" (as CallOverlay). Never on a locked phone. */
object SaleCard {
  private const val STAYS_MS = 45_000L
  private val main = Handler(Looper.getMainLooper())
  private class Card(val id: String, val view: View, val title: TextView, val detail: TextView)
  private var card: Card? = null
  private val timeout = Runnable { remove() }

  fun show(context: Context, id: String, chat: JSONObject) { main.post { open(context.applicationContext, id, chat) } }
  fun change(id: String, chat: JSONObject) { main.post { card?.takeIf { it.id == id }?.let { fill(it, chat) } } }
  fun hide(id: String) { main.post { if (card?.id == id) remove() } }

  private fun remove() {
    main.removeCallbacks(timeout)
    val shown = card ?: return
    card = null
    try { shown.view.context.getSystemService(WindowManager::class.java)?.removeView(shown.view) } catch (error: Exception) { /* already gone */ }
  }
  private fun fill(card: Card, chat: JSONObject) {
    card.title.text = chat.optString("title")
    val lines = chat.optJSONArray("lines")
    card.detail.text = if (lines != null && lines.length() > 0) "${lines.optString(0)}\n${chat.optString("text")}" else chat.optString("text")
  }

  @SuppressLint("SetTextI18n")
  private fun open(context: Context, id: String, chat: JSONObject) {
    if (!CallPopup.canDraw(context) || context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked != false) return
    remove()
    val windows = context.getSystemService(WindowManager::class.java) ?: return
    val dp = { value: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), context.resources.displayMetrics).toInt() }
    val label = { size: Float, colour: String, bold: Boolean -> TextView(context).apply {
      setTextColor(Color.parseColor(colour)); setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
      if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
    } }
    val rounded = { colour: String, radius: Int -> GradientDrawable().apply { setColor(Color.parseColor(colour)); setCornerRadius(dp(radius).toFloat()) } }
    val title = label(18f, "#1E293B", true).apply { setMaxLines(2); ellipsize = TextUtils.TruncateAt.END }
    val detail = label(15f, "#1E293B", false).apply { setMaxLines(4); ellipsize = TextUtils.TruncateAt.END }
    val button = { text: String, colour: String, act: () -> Unit -> label(17f, "#171615", true).apply {
      setText(text); setGravity(Gravity.CENTER); background = rounded(colour, 16)
      setOnClickListener { remove(); act() }
    } }
    val buttons = LinearLayout(context).apply {
      addView(button("I'm going", "#D4AF37") { context.sendBroadcast(LiveNotices.going(context, id)) }, LinearLayout.LayoutParams(0, dp(54), 3f).apply { rightMargin = dp(8) })
      addView(button("Open", "#EDF1F6") { try { context.startActivity(LiveNotices.open(context, id)) } catch (error: Exception) { /* the notice stays */ } }, LinearLayout.LayoutParams(0, dp(54), 2f))
    }
    val body = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL; background = rounded("#FFFFFF", 22); elevation = dp(10).toFloat()
      setPadding(dp(18), dp(16), dp(18), dp(16))
      addView(title); addView(detail); addView(buttons, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
    }
    val frame = FrameLayout(context).apply {
      setPadding(dp(10), dp(36), dp(10), dp(16)); clipToPadding = false
      addView(body, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }
    @Suppress("DEPRECATION")
    val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
    val layout = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, type,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT)
    layout.gravity = Gravity.TOP
    val shown = Card(id, frame, title, detail)
    fill(shown, chat)
    try { windows.addView(frame, layout) } catch (error: Exception) { return /* taken away in Android's settings meanwhile */ }
    card = shown
    main.postDelayed(timeout, STAYS_MS)
  }
}
