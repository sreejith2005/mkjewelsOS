package com.jewelos.mobile.calls

import android.Manifest
import android.app.Notification
import android.content.ComponentName
import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.ContactsContract
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.util.UUID

/**
 * WhatsApp calls (migration 0591, Android only, like Salestrail): WhatsApp does not put its calls in the phone's call
 * log, but it shows a notification while a call rings and lasts, and one for a missed call. With notification access
 * and "Log WhatsApp calls" on, JewelOS reads only those call notifications of WhatsApp and WhatsApp Business (never a
 * message): who (the contact's name, turned into the number through the phone's contacts, or the number itself), in
 * or out, answered, and how long. The call becomes an entry the page hands to the server, which keeps it only when
 * the number is a client's.
 */
class WhatsAppCallListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn != null) runCatching { WhatsAppCalls.posted(applicationContext, sbn) }
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    if (sbn != null) runCatching { WhatsAppCalls.removed(applicationContext, sbn) }
  }
}

object WhatsAppCalls {
  private val PACKAGES = setOf("com.whatsapp", "com.whatsapp.w4b")
  private val CALL_WORDS = Regex("(voice|video) call|calling|ringing", RegexOption.IGNORE_CASE)
  private val MISSED = Regex("missed (voice|video) call", RegexOption.IGNORE_CASE)
  private val INCOMING = Regex("incoming", RegexOption.IGNORE_CASE)
  private val OUTGOING = Regex("calling|ringing", RegexOption.IGNORE_CASE)
  private val ONGOING = Regex("ongoing", RegexOption.IGNORE_CASE)

  /** Is notification access on for JewelOS? */
  fun accessGranted(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
    val me = ComponentName(context, WhatsAppCallListener::class.java).flattenToString()
    return enabled.split(':').any { it.equals(me, ignoreCase = true) }
  }

  /** The screen where the person allows notification access. */
  fun accessIntent(): Intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

  fun posted(context: Context, sbn: StatusBarNotification) {
    if (sbn.packageName !in PACKAGES || !CallStore.whatsappEnabled(context)) return
    val n = sbn.notification ?: return
    val title = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = n.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    val now = System.currentTimeMillis()
    if (title.isEmpty()) return
    if (MISSED.containsMatchIn(text)) { missed(context, title, now); return }
    if (n.category != Notification.CATEGORY_CALL && !CALL_WORDS.containsMatchIn(text)) return
    val connected = n.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER) || ONGOING.containsMatchIn(text)
    val known = CallStore.whatsAppCall(context, sbn.key)
    val call = known ?: JSONObject().put("title", title).put("startedAt", now)
      .put("inbound", INCOMING.containsMatchIn(text) || (n.fullScreenIntent != null && !OUTGOING.containsMatchIn(text)))
    if (connected && !call.has("connectedAt")) {
      // A running call's notification counts from when it connected.
      val base = n.`when`
      call.put("connectedAt", if (base in (now - 3_600_000L)..now) base else now)
    }
    CallStore.putWhatsAppCall(context, sbn.key, call)
  }

  fun removed(context: Context, sbn: StatusBarNotification) {
    if (sbn.packageName !in PACKAGES) return
    val call = CallStore.whatsAppCall(context, sbn.key) ?: return
    CallStore.putWhatsAppCall(context, sbn.key, null)
    val now = System.currentTimeMillis()
    val title = call.optString("title")
    val inbound = call.optBoolean("inbound")
    val connectedAt = if (call.has("connectedAt")) call.optLong("connectedAt") else null
    var number = numberFor(context, title)
    var popup = false
    if (!inbound) {
      // A call placed from JewelOS: its number when WhatsApp shows only a name, and its sheet now.
      CallStore.takeWhatsAppIntent(context, now)?.let { intent ->
        if (number.isEmpty() || CallDevice.sameNumber(number, intent.optString("number"))) { number = intent.optString("number"); popup = true }
      }
    }
    CallStore.setLastWhatsAppEnd(context, title, now)
    add(context, inbound, number, call.optLong("startedAt", now), now, connectedAt)
    CallsModule.emit(JSONObject().put("kind", "calls.changed"))
    // Only for the call placed from JewelOS: the phone cannot tell a client's call from a friend's (the page can).
    if (popup) CallPopup.show(context, placed = true)
  }

  /** WhatsApp's "Missed voice call": a call that rang while no call notification was seen (the phone was locked, say). */
  private fun missed(context: Context, title: String, now: Long) {
    val last = CallStore.lastWhatsAppEnd(context)
    if (last != null && last.optString("title") == title && now - last.optLong("at") < 120_000) return
    CallStore.setLastWhatsAppEnd(context, title, now)
    add(context, true, numberFor(context, title), now, now, null)
    CallsModule.emit(JSONObject().put("kind", "calls.changed"))
  }

  private fun add(context: Context, inbound: Boolean, number: String, startedAt: Long, endedAt: Long, connectedAt: Long?) {
    CallStore.add(context, JSONObject()
      .put("entryId", "w-" + UUID.randomUUID().toString().replace("-", ""))
      .put("channel", "whatsapp").put("direction", if (inbound) "inbound" else "outbound").put("number", number)
      .put("startedAt", connectedAt ?: startedAt).put("endedAt", endedAt)
      // Nothing to look up later: WhatsApp's calls are not in the call log and have no phone recording.
      .put("finalized", true).put("callStartedAt", connectedAt ?: startedAt)
      .put("durationSeconds", if (connectedAt == null) 0 else ((endedAt - connectedAt) / 1000).toInt().coerceIn(0, 86_400))
      .put("answered", connectedAt != null))
    AlertsService.poke(1_000)
  }

  /** The number WhatsApp shows, or the saved contact's number for the name it shows; empty when neither is known. */
  fun numberFor(context: Context, title: String): String {
    val digits = title.filter { it.isDigit() }
    if (digits.length in 8..15 && title.none { it.isLetter() }) return (if (title.trim().startsWith("+")) "+" else "") + digits
    if (!CallDevice.granted(context, Manifest.permission.READ_CONTACTS)) return ""
    return try {
      context.contentResolver.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
        arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER),
        "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} = ?", arrayOf(title), null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0)?.trim().orEmpty() else ""
      } ?: ""
    } catch (error: SecurityException) { "" }
  }
}

/**
 * Brings JewelOS to the front when a call with a client ends, so the after-call sheet is filled in at once (Runo's
 * popup, migration 0591). Android lets an app start itself from the background only with "Display over other apps";
 * without it nothing happens and the sheet waits for the person to open JewelOS.
 */
object CallPopup {
  fun canDraw(context: Context): Boolean = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context)

  fun accessIntent(context: Context): Intent =
    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

  /** The form comes over other apps: the person allowed it, and Android does. */
  fun ready(context: Context): Boolean = CallStore.popupEnabled(context) && canDraw(context)

  private fun maker(vararg names: String) = Build.MANUFACTURER.lowercase().let { maker -> names.any { maker.contains(it) } }

  /**
   * Xiaomi and Vivo ask one permission more before an app may open a window while another app is on the screen (app 9).
   * "allowed" only where the phone tells it, "ask" until the person was taken there once, then "opened": a phone that does
   * not tell must not keep the person waiting.
   */
  fun background(context: Context): String {
    val xiaomi = maker("xiaomi", "redmi", "poco")
    if (!xiaomi && !maker("vivo", "iqoo")) return "not_needed"
    if (xiaomi) {
      // Xiaomi's own switch "Display pop-up windows while running in the background"; it has no public name.
      val mode = try {
        AppOpsManager::class.java.getMethod("checkOpNoThrow", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, String::class.java)
          .invoke(context.getSystemService(Context.APP_OPS_SERVICE), XIAOMI_BACKGROUND_WINDOW, context.applicationInfo.uid, context.packageName) as? Int
      } catch (error: Exception) { null }
      if (mode == AppOpsManager.MODE_ALLOWED) return "allowed"
    }
    return if (CallStore.backgroundPopupOpened(context)) "opened" else "ask"
  }

  /** The maker's page with that permission, best first; the caller ends with the app's own settings. */
  fun backgroundPages(context: Context): List<Intent> = listOf(
    Intent("miui.intent.action.APP_PERM_EDITOR").setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity").putExtra("extra_pkgname", context.packageName),
    Intent("miui.intent.action.APP_PERM_EDITOR").putExtra("extra_pkgname", context.packageName),
    Intent().setClassName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.SoftPermissionDetailActivity").putExtra("packagename", context.packageName),
  )
  private const val XIAOMI_BACKGROUND_WINDOW = 10021

  /** `placed`: the call was placed from JewelOS, which shows the form itself while it is on the screen. */
  fun show(context: Context, placed: Boolean = false) {
    if (!ready(context)) return
    // App 4 (owner 2026-12-22): the after-call form floats over whatever is on the screen, like Runo's; JewelOS itself
    // comes forward only when the floating window cannot be shown.
    if (CallOverlay.show(context, overJewelOS = !placed && CallStore.formForEveryCall(context))) return
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    try { context.startActivity(intent) } catch (error: Exception) { /* Android refused: the sheet waits in JewelOS */ }
  }
}
