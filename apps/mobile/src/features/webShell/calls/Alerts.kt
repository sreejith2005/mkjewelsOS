package com.jewelos.mobile.calls

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.provider.CallLog
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * Phone alerts without Firebase (migration 0600, owner decision 2026-12-22: Supabase only). The page, signed in,
 * registers this phone and hands the app a device id and secret; the app never holds the person's session. A small
 * foreground service asks JewelOS for new notifications every minute (AlertsService), an inexact alarm every 15
 * minutes and a restart wake it again (AlertsReceiver), and each new notification is shown in the phone's shade.
 * While a customer chat is being followed live that this person would be told about, it asks every 10 seconds (0683), and a line
 * to Supabase Realtime tells it at once that there is something to ask for (LiveLine, 0686).
 * Tapping one opens that page in JewelOS. Signing out unregisters the phone and stops all of it.
 */
object Alerts {
  private const val PREFS = "jewelos_alerts"
  const val CHANNEL = "jewelos_alerts"
  const val SERVICE_CHANNEL = "jewelos_alerts_service"
  const val LIVE_CHANNEL = "jewelos_live_sales"
  private const val LIVE_MINUTES = 15L

  /** How long to wait before asking again. The server says so with every answer. */
  @Volatile var nextMs = 60_000L
    private set

  /** This phone's channel in Supabase Realtime, when its person is told about a store. */
  @Volatile var topic: String? = null
    private set

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** One random id per installation, so the server can replace this phone's registration on a new sign-in. */
  fun installationId(context: Context): String {
    val prefs = prefs(context)
    prefs.getString("installation", null)?.let { return it }
    val id = UUID.randomUUID().toString()
    prefs.edit().putString("installation", id).apply()
    return id
  }

  data class Device(val url: String, val anonKey: String, val deviceId: String, val secret: String)

  fun device(context: Context): Device? {
    val prefs = prefs(context)
    val url = prefs.getString("url", null) ?: return null
    val key = prefs.getString("anonKey", null) ?: return null
    val id = prefs.getString("deviceId", null) ?: return null
    val secret = prefs.getString("secret", null) ?: return null
    return Device(url, key, id, secret)
  }

  fun save(context: Context, url: String, anonKey: String, deviceId: String, secret: String) {
    require(Regex("^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$").matches(url)) { "command_rejected" }
    require(Regex("^[A-Za-z0-9._-]{20,1000}$").matches(anonKey)) { "command_rejected" }
    require(Regex("^[0-9a-f-]{36}$").matches(deviceId)) { "command_rejected" }
    require(Regex("^[0-9a-f]{64}$").matches(secret)) { "command_rejected" }
    prefs(context).edit().putString("url", url.trimEnd('/')).putString("anonKey", anonKey).putString("deviceId", deviceId).putString("secret", secret).apply()
  }

  fun clear(context: Context) {
    topic = null
    LiveNotices.clear(context)
    prefs(context).edit().remove("url").remove("anonKey").remove("deviceId").remove("secret").apply()
  }

  fun notificationsAllowed(context: Context): Boolean =
    Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

  fun batteryUnrestricted(context: Context): Boolean =
    Build.VERSION.SDK_INT < 23 || (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)

  /** Makers whose phones stop an app in the background unless it is on in their own list (app 6). */
  private val AUTOSTART_MAKERS = listOf("xiaomi", "redmi", "poco", "oppo", "realme", "vivo", "iqoo", "huawei", "honor")

  /** The person was taken to that list once; Android cannot say whether JewelOS is on in it. */
  fun confirmAutostart(context: Context) { prefs(context).edit().putBoolean("autostartOpened", true).apply() }
  private fun autostart(context: Context): String =
    if (AUTOSTART_MAKERS.none { Build.MANUFACTURER.lowercase().contains(it) }) "not_needed" else if (prefs(context).getBoolean("autostartOpened", false)) "opened" else "ask"

  fun status(context: Context): JSONObject = JSONObject()
    .put("installation_id", installationId(context))
    .put("device_id", device(context)?.deviceId ?: JSONObject.NULL)
    .put("notifications", notificationsAllowed(context))
    .put("battery", batteryUnrestricted(context))
    .put("autostart", autostart(context))

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "JewelOS alerts", NotificationManager.IMPORTANCE_HIGH)
      .apply { description = "Tasks, reminders and other JewelOS notifications" })
    manager.createNotificationChannel(NotificationChannel(LIVE_CHANNEL, "Live sale alerts", NotificationManager.IMPORTANCE_HIGH)
      .apply { description = "A customer chat that needs you now"; enableVibration(true); vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 400) })
    manager.createNotificationChannel(NotificationChannel(SERVICE_CHANNEL, "JewelOS in the background", NotificationManager.IMPORTANCE_MIN)
      .apply { description = "Keeps reminders and calls up to date while the app is closed"; setShowBadge(false) })
  }

  /**
   * Asks JewelOS for new notifications and shows them. False when the server no longer knows this phone (signed out
   * elsewhere, another person signed in on it, or the account was switched off): the app then stops asking.
   */
  @Synchronized fun poll(context: Context): Boolean {
    val device = device(context) ?: return false
    try {
      var (code, body) = ask(device, "pull_push_notifications_v3")
      if (code == 404) { val older = ask(device, "pull_push_notifications_v2"); code = older.first; body = older.second } // Before migration 0686.
      // Unless the person signed in again meanwhile: then the refusal is about the sign-in before.
      if (code == 401 || code == 403) { if (device(context) != device) return true; clear(context); return false }
      if (code !in 200..299) return true
      val answer = runCatching { JSONObject(body) }.getOrNull()
      val rows = answer?.optJSONArray("items") ?: runCatching { JSONArray(body) }.getOrNull() ?: return true
      nextMs = (answer?.optLong("next_seconds", 60) ?: 60).coerceIn(10, 60) * 1000
      topic = answer?.optString("topic")?.takeIf { it.startsWith("phone:") }
      val chats = answer?.optJSONArray("chats")
      if (rows.length() > 0 || (chats?.length() ?: 0) > 0) channels(context)
      if (chats != null && notificationsAllowed(context)) for (id in LiveNotices.update(context, chats)) runCatching { ask(device, "push_live_shown", id) }
      for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: continue
        show(context, row.optString("id"), row.optString("title"), row.optString("message"), row.optString("link").takeIf { it.startsWith("/") }, row.optBoolean("urgent"))
      }
      return true
    } catch (error: Exception) {
      // No network or a slow server: the next round asks again, less and less often.
      nextMs = (nextMs * 2).coerceAtMost(60_000)
      return true
    }
  }

  /** "I'm going": answers all open alerts of that chat for everybody. */
  fun going(context: Context, session: String) {
    device(context)?.let { runCatching { ask(it, "push_live_going", session) } }
    poll(context)
  }

  private fun ask(device: Device, function: String, session: String? = null): Pair<Int, String> {
    val connection = (URL("${device.url}/rest/v1/rpc/$function").openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 15_000
      readTimeout = 15_000
      doOutput = true
      setRequestProperty("apikey", device.anonKey)
      setRequestProperty("Authorization", "Bearer ${device.anonKey}")
      setRequestProperty("Content-Type", "application/json")
      setRequestProperty("Accept", "application/json")
    }
    try {
      connection.outputStream.use { it.write(JSONObject().put("p_device_id", device.deviceId).put("p_secret", device.secret).apply { if (session != null) put("p_session", session) }.toString().toByteArray()) }
      val code = connection.responseCode
      return code to if (code in 200..299) connection.inputStream.bufferedReader().use { it.readText() } else ""
    } finally {
      connection.disconnect()
    }
  }

  private fun show(context: Context, id: String, title: String, message: String, link: String?, urgent: Boolean) {
    if (!notificationsAllowed(context)) return
    val open = Intent(Intent.ACTION_VIEW, Uri.parse("jewelos://" + (link ?: "/notifications").removePrefix("/")))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val tap = PendingIntent.getActivity(context, id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val note = builder(context, if (urgent) LIVE_CHANNEL else CHANNEL)
      .setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle(title.ifBlank { "JewelOS" })
      .setContentText(message)
      .setStyle(Notification.BigTextStyle().bigText(message))
      .setAutoCancel(true)
      .setContentIntent(tap)
      // Once the customer has gone it says nothing useful any more.
      .apply { if (urgent && Build.VERSION.SDK_INT >= 26) setTimeoutAfter(LIVE_MINUTES * 60_000) }
      .build()
    context.getSystemService(NotificationManager::class.java)?.notify(id.hashCode(), note)
  }

  @Suppress("DEPRECATION")
  fun builder(context: Context, channel: String): Notification.Builder =
    if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, channel) else Notification.Builder(context)

  /** The inexact 15-minute alarm that wakes the check again if Android stopped the service. */
  fun scheduleAlarm(context: Context) {
    val alarm = context.getSystemService(AlarmManager::class.java) ?: return
    alarm.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
      AlarmManager.INTERVAL_FIFTEEN_MINUTES, alarmIntent(context))
  }

  fun cancelAlarm(context: Context) {
    context.getSystemService(AlarmManager::class.java)?.cancel(alarmIntent(context))
  }

  private fun alarmIntent(context: Context): PendingIntent =
    PendingIntent.getBroadcast(context, 6001, Intent(context, AlertsReceiver::class.java).setAction(AlertsReceiver.ACTION_CHECK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
}

/**
 * Keeps JewelOS working while its page is closed: asks for new notifications every minute and hands the phone's calls over
 * (CallSync, app 6) every minute and the moment Android writes one. Shown in the shade as a quiet "JewelOS is on".
 */
class AlertsService : Service() {
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private var callsAt = 0L
  private var line: LiveLine? = null
  /** Keeps the phone from dozing between two questions while a chat is followed live, and never longer than that. */
  private val awake by lazy {
    (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jewelos:live-sale").apply { setReferenceCounted(false) }
  }
  private val tick = object : Runnable {
    override fun run() {
      if (!Alerts.poll(this@AlertsService) && Alerts.device(this@AlertsService) == null) { stopSelf(); return }
      // The phone's calls stay at once a minute, however often alerts are asked for.
      if (SystemClock.elapsedRealtime() - callsAt >= INTERVAL_MS - 5_000) {
        callsAt = SystemClock.elapsedRealtime()
        watchCallLog()
        CallSync.run(this@AlertsService)
      }
      Alerts.device(this@AlertsService).let { line?.keep(it?.url, it?.anonKey, Alerts.topic) }
      if (Alerts.nextMs < INTERVAL_MS) awake.acquire(Alerts.nextMs + 20_000)
      handler?.postDelayed(this, Alerts.nextMs)
    }
  }
  private val callsNow = Runnable { CallSync.run(this) }
  private var callLog: ContentObserver? = null

  /** Android writes every call to its history: a new row is handed over at once. Asked again until the person allows it. */
  private fun watchCallLog() {
    if (callLog != null || !CallDevice.granted(this, Manifest.permission.READ_CALL_LOG)) return
    val observer = object : ContentObserver(handler) { override fun onChange(selfChange: Boolean) { callsSoon(1_500) } }
    try { contentResolver.registerContentObserver(CallLog.Calls.CONTENT_URI, true, observer); callLog = observer } catch (error: SecurityException) { /* asked again in a minute */ }
  }

  private fun callsSoon(delayMs: Long) { handler?.let { it.removeCallbacks(callsNow); it.postDelayed(callsNow, delayMs) } }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    Alerts.channels(this)
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val tap = open?.let { PendingIntent.getActivity(this, 6002, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    val note = Alerts.builder(this, Alerts.SERVICE_CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle("JewelOS is on")
      .setContentText("Reminders and calls are kept up to date").setOngoing(true).setContentIntent(tap).build()
    try {
      if (Build.VERSION.SDK_INT >= 34) startForeground(NOTE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(NOTE_ID, note)
    } catch (error: Exception) {
      // Android refused a foreground start from the background: the 15-minute alarm keeps checking.
      stopSelf(); return
    }
    thread = HandlerThread("jewelos-alerts").also { it.start() }
    handler = Handler(thread!!.looper).also { own ->
      // A knock: ask now, and go on from here.
      line = LiveLine(own) { awake.acquire(20_000); own.removeCallbacks(tick); own.post(tick) }
      own.post(tick)
    }
    current = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int =
    if (Alerts.device(this) == null) { stopSelf(); START_NOT_STICKY } else START_STICKY

  override fun onDestroy() {
    current = null
    callLog?.let { contentResolver.unregisterContentObserver(it) }
    handler?.removeCallbacks(tick)
    handler?.removeCallbacks(callsNow)
    line?.let { open -> handler?.post { open.close() } }
    thread?.quitSafely()
    if (awake.isHeld) awake.release()
    super.onDestroy()
  }

  companion object {
    private const val NOTE_ID = 6000
    private const val INTERVAL_MS = 60_000L
    @Volatile private var current: AlertsService? = null

    /** For Call Diagnostics (app 8). */
    fun running(): Boolean = current != null

    /** Hands calls over now. False when the service is not running. */
    fun poke(delayMs: Long = 0): Boolean { val service = current ?: return false; service.callsSoon(delayMs); return true }

    fun start(context: Context) {
      if (Alerts.device(context) == null) return
      Alerts.scheduleAlarm(context)
      val intent = Intent(context, AlertsService::class.java)
      try { if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent) }
      catch (error: Exception) { /* not allowed from the background now; the alarm checks instead */ }
    }

    fun stop(context: Context) {
      Alerts.cancelAlarm(context)
      context.stopService(Intent(context, AlertsService::class.java))
    }
  }
}

/** The 15-minute alarm, a phone restart and an app update: check now and start the service again. */
class AlertsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_GOING) {
      val session = intent.data?.schemeSpecificPart?.takeIf { Regex("^[0-9a-f-]{36}$").matches(it) } ?: return
      if (intent.getStringExtra("key") != Alerts.installationId(context)) return
      val result = goAsync()
      Thread { try { Alerts.going(context, session) } finally { result.finish() } }.start()
      return
    }
    if (intent.action !in setOf(ACTION_CHECK, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)) return
    if (Alerts.device(context) == null) return
    val result = goAsync()
    Thread {
      try {
        if (Alerts.poll(context)) AlertsService.start(context)
        // Android may refuse to start the service from the background: the calls go up from here then.
        if (!AlertsService.poke()) CallSync.run(context)
      } finally { result.finish() }
    }.start()
  }

  companion object {
    const val ACTION_CHECK = "com.jewelos.mobile.alerts.CHECK"
    const val ACTION_GOING = "com.jewelos.mobile.alerts.GOING"
  }
}
