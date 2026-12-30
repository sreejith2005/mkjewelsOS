package com.jewelos.mobile.calls

import android.Manifest
import android.app.ActivityManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import org.json.JSONObject

/**
 * What Call Diagnostics shows about this phone (app 8, migration 0668): what Android allows, whether the background
 * service runs, when calls last went up, and the last thing that failed. It is about the phone and never about its calls:
 * no number, name, recording, address, device id or secret is in it, and an error is one of our own short codes.
 */
object CallHealth {
  private const val PREFS = "jewelos_calls_health"
  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** The last request of the page that failed: its kind and one of the codes of CallsCommands.errorCode. */
  fun note(context: Context, kind: String, code: String) {
    prefs(context).edit().putString("errorKind", kind.take(40)).putString("errorCode", code.take(40)).putLong("errorAt", System.currentTimeMillis()).apply()
  }

  /**
   * How the person answered Android's questions (from the shell, never from a page): Android itself only says "not granted",
   * which can mean not asked yet, refused once, or refused for good.
   */
  fun notePermissions(context: Context, answers: JSONObject) {
    val edit = prefs(context).edit()
    for (key in answers.keys()) if (key.startsWith("android.permission.")) edit.putString("p:$key", answers.optString(key).take(20))
    edit.apply()
  }

  /** granted, denied (may be asked again), blocked (only Android's settings help), not_asked, or not_needed on this Android. */
  private fun permission(context: Context, name: String, since: Int = 1, until: Int = Int.MAX_VALUE): String = when {
    Build.VERSION.SDK_INT !in since..until -> "not_needed"
    CallDevice.granted(context, name) -> "granted"
    else -> when (prefs(context).getString("p:$name", null)) { null -> "not_asked"; "never_ask_again" -> "blocked"; else -> "denied" }
  }

  /** ready when any slot has a working SIM. Needs no permission. */
  private fun sim(context: Context): String {
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) return "no_telephony"
    val telephony = context.getSystemService(TelephonyManager::class.java) ?: return "unknown"
    @Suppress("DEPRECATION")
    val slots = if (Build.VERSION.SDK_INT >= 30) telephony.activeModemCount else telephony.phoneCount
    val states = (0 until maxOf(slots, 1)).map { slot -> try { if (Build.VERSION.SDK_INT >= 26) telephony.getSimState(slot) else telephony.simState } catch (error: Exception) { TelephonyManager.SIM_STATE_UNKNOWN } }
    return when {
      states.any { it == TelephonyManager.SIM_STATE_READY } -> "ready"
      states.any { it == TelephonyManager.SIM_STATE_PIN_REQUIRED || it == TelephonyManager.SIM_STATE_PUK_REQUIRED || it == TelephonyManager.SIM_STATE_NETWORK_LOCKED } -> "locked"
      states.all { it == TelephonyManager.SIM_STATE_ABSENT } -> "none"
      else -> "unknown"
    }
  }

  private fun dialer(context: Context): String {
    val name = try { context.getSystemService(TelecomManager::class.java)?.defaultDialerPackage } catch (error: Exception) { null } ?: return "unknown"
    return if (name.startsWith("com.samsung.")) "samsung" else if (name.startsWith("com.google.android.dialer")) "google" else "other"
  }

  /** How much Android lets JewelOS do while it is closed. "rare" and "restricted" are what Samsung calls sleeping. */
  private fun background(context: Context): JSONObject {
    val out = JSONObject().put("unrestricted", Alerts.batteryUnrestricted(context))
      .put("power_save", (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode)
    if (Build.VERSION.SDK_INT < 28) return out
    out.put("restricted", context.getSystemService(ActivityManager::class.java)?.isBackgroundRestricted == true)
    val bucket = try { context.getSystemService(UsageStatsManager::class.java)?.appStandbyBucket } catch (error: Exception) { null }
    if (bucket != null) out.put("bucket", if (bucket <= UsageStatsManager.STANDBY_BUCKET_ACTIVE) "active" else if (bucket <= UsageStatsManager.STANDBY_BUCKET_WORKING_SET) "working_set"
      else if (bucket <= UsageStatsManager.STANDBY_BUCKET_FREQUENT) "frequent" else if (bucket <= UsageStatsManager.STANDBY_BUCKET_RARE) "rare" else "restricted")
    return out
  }

  fun report(context: Context): JSONObject {
    val app = context.packageManager.getPackageInfo(context.packageName, 0)
    val health = prefs(context)
    val out = JSONObject()
      .put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT).put("maker", Build.MANUFACTURER).put("model", Build.MODEL)
      .put("app", app.versionName ?: "").put("bridge", CallSync.APP_VERSION)
      .put("permissions", JSONObject()
        .put("call", permission(context, Manifest.permission.CALL_PHONE))
        .put("phone_state", permission(context, Manifest.permission.READ_PHONE_STATE))
        .put("phone_numbers", permission(context, Manifest.permission.READ_PHONE_NUMBERS, 26))
        .put("call_log", permission(context, Manifest.permission.READ_CALL_LOG))
        .put("recordings", permission(context, CallDevice.audioPermission()))
        .put("contacts", permission(context, Manifest.permission.READ_CONTACTS))
        .put("notifications", permission(context, Manifest.permission.POST_NOTIFICATIONS, 33)))
      .put("access", JSONObject().put("notifications", WhatsAppCalls.accessGranted(context)).put("overlay", CallPopup.canDraw(context)))
      .put("sim", sim(context)).put("sims", CallSims.list(context)?.size ?: JSONObject.NULL)
      .put("dialer", dialer(context))
      .put("logging", CallStore.incomingEnabled(context))
      .put("service", JSONObject().put("registered", Alerts.device(context) != null).put("running", AlertsService.running()))
      .put("background", background(context))
      .put("sync", CallSync.health(context).put("waiting", CallStore.waitingCount(context)))
      .put("recorder", JSONObject().put("state", CallStore.recorderState(context)).put("found_at", CallStore.recorderFoundAt(context).takeIf { it > 0 } ?: JSONObject.NULL))
    health.getString("errorCode", null)?.let { out.put("error", JSONObject().put("code", it).put("kind", health.getString("errorKind", "")).put("at", health.getLong("errorAt", 0L))) }
    return out
  }
}
