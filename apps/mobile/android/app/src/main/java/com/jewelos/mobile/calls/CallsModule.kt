package com.jewelos.mobile.calls

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.telecom.TelecomManager
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * JewelOS Calling's native side (migration 0588, docs/CALLING.md). Commands come only from the page on the web origin,
 * through the shell's own bridge nonce, already parsed by webShellBridge.ts:
 *   calls.dial     dial a number over the phone's own SIM for a JewelOS call
 *   calls.pending  the calls that ended, with the call log's answer and the recording found
 *   calls.upload   send one call's recording to a one-time storage address
 *   calls.ack      forget calls the server has taken
 *   calls.settings switch on logging every call on the phone (caller ID too); since app 2 (migration 0591) also
 *                  WhatsApp calls and the popup when a call ends. Since app 3 (migration 0594) only switches on: once
 *                  allowed, logging stays on (owner 2026-12-21), and every call comes from Android's call history
 *   calls.status   what Android allows and how many calls wait
 *   calls.sims     the SIMs in this phone, for "Which SIM is your official number?" (app 7, migration 0665)
 *   calls.access   open Android's screen for notification access or "Display over other apps" (app 2), or the
 *                  app's own settings to allow a permission refused for good, or the Phone app's call settings to
 *                  switch auto call recording on (app 3)
 *   calls.mark     a client's number: open JewelOS when a call with it ends (app 2; remembered since app 3)
 *   calls.whatsapp open WhatsApp on a client's number for a JewelOS call, and follow that call (app 2)
 *   calls.diagnostics  what Call Diagnostics shows about the phone, never about its calls (app 8, migration 0668)
 *   calls.form     whether every call on an official SIM asks for the after-call form (app 9)
 *   calls.restart  "Retry connection": start the background service again and hand the calls over now (app 8)
 *
 * Every command is answered, with its result or a short code. Since app 8 on two queues: reading the call history, looking
 * for recordings and signing the phone in or out never hold up what the person is waiting for on the screen.
 */
class CallsModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "JewelOSCalls"
  private val commands = CallsCommands(context) { context.currentActivity }

  init { emitter = { value -> if (context.hasActiveReactInstance()) context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("JewelOSCalls", value.toString()) } }

  @ReactMethod fun bridgeToken(promise: Promise) {
    // Per-shell capability, never persisted or used as a server credential.
    val bytes = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
    promise.resolve(bytes.joinToString("") { "%02x".format(it.toInt() and 255) })
  }

  private val screen = Executors.newSingleThreadExecutor()
  private val work = Executors.newSingleThreadExecutor()

  @ReactMethod fun command(raw: String, promise: Promise) {
    val command = try { JSONObject(raw) } catch (error: Exception) { promise.reject("command_rejected", "command_rejected"); return }
    val kind = command.optString("kind")
    try {
      (if (kind in WORK) work else screen).execute {
        try { promise.resolve(commands.run(command).toString()) }
        catch (error: Throwable) {
          val code = CallsCommands.errorCode(error)
          try { CallHealth.note(context, kind, code) } catch (ignored: Exception) { /* the answer matters more */ }
          promise.reject(code, code)
        }
      }
    } catch (error: RejectedExecutionException) { promise.reject("calls_unavailable", "calls_unavailable") }
  }

  override fun invalidate() { screen.shutdown(); work.shutdown(); super.invalidate() }

  @ReactMethod fun addListener(name: String) {}
  @ReactMethod fun removeListeners(count: Int) {}

  companion object {
    /** In this order among themselves; everything else is what a person waits for. */
    private val WORK = setOf("calls.pending", "calls.upload", "calls.ack", "calls.mark", "alerts.register", "alerts.unregister")
    @Volatile private var emitter: ((JSONObject) -> Unit)? = null
    /** The floating after-call window (CallOverlay) hears the same events while it is open. */
    @Volatile var overlayEmitter: ((JSONObject) -> Unit)? = null
    fun emit(value: JSONObject) { emitter?.invoke(value); overlayEmitter?.invoke(value) }
  }
}

/**
 * The calls commands, shared by the app's page (CallsModule) and the floating after-call window (CallOverlay), which
 * has no activity: commands that open another app need one and are refused there. Since app 4 also phone alerts
 * (migration 0600): alerts.status, alerts.register, alerts.unregister. Since app 5 (migration 0620) location.check.
 * Since app 6 (migration 0657) calls go up without a page (CallSync); the page still adds recordings and the form.
 */
class CallsCommands(private val context: Context, private val currentActivity: () -> Activity?) {
  fun run(command: JSONObject): JSONObject {
    // Added by the app itself (never by the page): the web origin the floating window loads.
    command.optJSONObject("shellPermissions")?.let { CallHealth.notePermissions(context, it) }
    command.optString("shellOrigin").takeIf { Regex("^https://[A-Za-z0-9.-]+(:[0-9]+)?$").matches(it) }?.let { CallStore.setWebOrigin(context, it) }
    return when (command.getString("kind")) {
      "calls.dial" -> dial(command)
      "calls.pending" -> pending()
      "calls.upload" -> upload(command)
      "calls.ack" -> ack(command)
      "calls.settings" -> {
        if (command.optBoolean("incoming")) CallStore.enableIncoming(context, System.currentTimeMillis())
        if (command.optBoolean("whatsapp")) CallStore.enableWhatsapp(context)
        if (command.optBoolean("popup")) CallStore.enablePopup(context)
        AlertsService.poke()
        status()
      }
      "calls.status" -> status()
      "calls.sims" -> {
        val sims = CallSims.list(context) ?: throw IllegalStateException("permission_denied")
        JSONObject().put("sims", CallSims.json(sims))
      }
      // The person just said which SIM is the official one: the service asks the server at once.
      "calls.sims_changed" -> { CallSync.askAgain(context); JSONObject().put("asked", AlertsService.poke()) }
      "calls.form" -> {
        CallStore.setFormForEveryCall(context, command.getBoolean("on"))
        JSONObject().put("on", CallStore.formForEveryCall(context)).put("shows", CallPopup.ready(context))
      }
      "calls.access" -> access(command.getString("what"))
      "calls.mark" -> { CallStore.markClient(context, command.getString("number")); JSONObject().put("marked", true) }
      "calls.whatsapp" -> whatsapp(command)
      "alerts.status" -> Alerts.status(context)
      "alerts.register" -> {
        Alerts.save(context, command.getString("url"), command.getString("anonKey"), command.getString("deviceId"), command.getString("secret"))
        CallSync.forget(context)
        AlertsService.start(context)
        Alerts.status(context)
      }
      "location.check" -> LocationCheck.run(context)
      "calls.diagnostics" -> CallHealth.report(context)
      "calls.restart" -> {
        CallSync.askAgain(context)
        AlertsService.start(context)
        AlertsService.poke()
        JSONObject().put("registered", Alerts.device(context) != null)
      }
      "alerts.unregister" -> { CallStore.setFormForEveryCall(context, false); Alerts.clear(context); CallSync.forget(context); AlertsService.stop(context); Alerts.status(context) }
      else -> throw IllegalArgumentException("command_rejected")
    }
  }

  private fun dial(command: JSONObject): JSONObject {
    val number = command.getString("number")
    require(Regex("^\\+[1-9][0-9]{7,14}$").matches(number)) { "command_rejected" }
    val activity = currentActivity() ?: throw IllegalStateException("activity_required")
    // Without the dialler permission the dial pad opens with the number and the person presses Call.
    val direct = CallDevice.granted(context, Manifest.permission.CALL_PHONE)
    val intent = Intent(if (direct) Intent.ACTION_CALL else Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number)))
    CallStore.startOutgoing(context, command.getString("callId"), command.getString("store"), number, System.currentTimeMillis())
    try { activity.startActivity(intent) } catch (error: ActivityNotFoundException) { throw IllegalStateException("no_dialer") }
    return JSONObject().put("placed", if (direct) "call" else "dial_pad").put("tracking", CallDevice.granted(context, Manifest.permission.READ_PHONE_STATE))
  }

  /**
   * Ended calls, completed from the call log. A call goes to the page as soon as Android has written it, so its sheet
   * opens at once (migration 0595); its recording is looked for on each later ask, for up to three minutes, and
   * `recording_wait` tells the page to keep the call until then. `soon`: ask again in a moment (a call just ended).
   */
  private fun pending(): JSONObject {
    val now = System.currentTimeMillis()
    // Every call in Android's history since the last time (app 3); a call that just ended may not be written yet.
    val more = CallStore.importHistory(context, now)
    val all = CallStore.entries(context)
    val ready = JSONArray()
    var soon = more || (CallStore.incomingEnabled(context) && CallStore.recentlyIdle(context, now))
    var waiting = if (soon) 1 else 0
    for (i in 0 until all.length()) {
      val entry = all.getJSONObject(i)
      val wasFinalized = entry.optBoolean("finalized")
      val wasDone = entry.optBoolean("recordingDone")
      if (!wasFinalized && !CallStore.finalize(context, entry, now)) { waiting++; soon = true; continue }
      if (!wasDone) lookForRecording(entry, now)
      if (!entry.optBoolean("recordingDone")) waiting++
      if (!wasFinalized || !wasDone) {
        CallStore.update(context, entry.getString("entryId")) { stored ->
          // Whether JewelOS has the call is CallSync's word, which may have come meanwhile.
          for (key in entry.keys()) if (key != "synced" && key != "retryAt" && key != "refusals") stored.put(key, entry.get(key))
        }
      }
      ready.put(forPage(entry))
    }
    return JSONObject().put("entries", ready).put("waiting", waiting).put("soon", soon)
  }

  /** The phone recorder's file of an answered call. Recorders save it when the call ends, sometimes much later. */
  private fun lookForRecording(entry: JSONObject, now: Long) {
    val answered = !entry.isNull("answered") && entry.optBoolean("answered")
    if (!answered || entry.has("recording") || !CallDevice.granted(context, CallDevice.audioPermission())) { entry.put("recordingDone", true); return }
    val ended = entry.optLong("endedAt")
    val recording = CallDevice.findRecording(context, entry.optString("number"), entry.optLong("callStartedAt", entry.optLong("startedAt")), ended)
    if (recording != null) {
      entry.put("recording", JSONObject().put("uri", recording.uri.toString()).put("name", recording.name).put("mime", recording.mime).put("bytes", recording.bytes))
      entry.put("recordingDone", true)
      CallStore.noteRecording(context, true)
    } else if (now - ended > RECORDING_WAIT_MS) {
      entry.put("recordingDone", true)
      // Long enough calls only: a few seconds' call may have no file on any phone.
      if (entry.optInt("durationSeconds") >= 10) CallStore.noteRecording(context, false)
    }
  }

  /** What the page gets: no file address, only the recording's type and size. */
  private fun forPage(entry: JSONObject): JSONObject {
    val out = JSONObject()
      .put("entry_id", entry.getString("entryId"))
      .put("call_id", entry.optString("callId").ifEmpty { null } ?: JSONObject.NULL)
      .put("store", entry.optString("store").ifEmpty { null } ?: JSONObject.NULL)
      .put("direction", entry.optString("direction"))
      .put("phone", entry.optString("number"))
      // Milliseconds since 1970; the page turns them into times.
      .put("started_ms", entry.optLong("callStartedAt", entry.optLong("startedAt")))
      .put("ended_ms", entry.optLong("endedAt"))
      .put("duration_seconds", entry.optInt("durationSeconds"))
      .put("answered", if (entry.isNull("answered")) JSONObject.NULL else entry.optBoolean("answered"))
      .put("uploaded", entry.optBoolean("uploaded"))
      .put("channel", entry.optString("channel").ifEmpty { "phone" })
      .put("rejected", entry.optBoolean("rejected"))
      .put("recording_wait", !entry.optBoolean("recordingDone"))
    entry.optString("logId").takeIf { it.isNotEmpty() }?.let { out.put("log_id", it) }
    // By official number (app 7): the SIM of the call; "none" when it was no official one or cannot be told.
    entry.optString("sim").takeIf { it.isNotEmpty() }?.let { out.put("sim", it) }
    entry.optJSONObject("recording")?.let { out.put("recording", JSONObject().put("mime", it.optString("mime")).put("bytes", it.optLong("bytes"))) }
    return out
  }

  /** Opens the Android screen where the person allows what the feature needs; the page reads the status on return. */
  private fun access(what: String): JSONObject {
    val intent = when (what) {
      "notifications" -> WhatsAppCalls.accessIntent()
      "overlay" -> CallPopup.accessIntent(context)
      "app" -> Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      // The Phone app's own call settings, where auto call recording is switched on (Samsung, Xiaomi, OnePlus, Vivo...).
      "recorder" -> { CallStore.confirmRecorder(context); Intent(TelecomManager.ACTION_SHOW_CALL_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
      // Running without battery limits: Android's own question (app 6), so one press is enough.
      "battery" -> Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      "autostart" -> { Alerts.confirmAutostart(context); return firstPage(AUTOSTART_PAGES.map { (app, page) -> Intent().setClassName(app, page) }) }
      "popup_background" -> { CallStore.confirmBackgroundPopup(context); return firstPage(CallPopup.backgroundPages(context)) }
      else -> throw IllegalArgumentException("command_rejected")
    }
    val activity = currentActivity() ?: throw IllegalStateException("activity_required")
    try { activity.startActivity(intent) } catch (error: ActivityNotFoundException) {
      // A phone without that question: Android's list of apps instead.
      if (what != "battery") throw IllegalStateException("activity_required")
      try { activity.startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      catch (again: ActivityNotFoundException) { throw IllegalStateException("activity_required") }
    }
    return status()
  }

  /**
   * Xiaomi, Oppo, Vivo and others have switches of their own: running in the background (app 6), pop-ups over other apps
   * (app 9). Their pages have no official address: the person is taken to the first one this phone knows, else to the
   * app's own settings.
   */
  private fun firstPage(known: List<Intent>): JSONObject {
    val activity = currentActivity() ?: throw IllegalStateException("activity_required")
    val pages = known +
      Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
    for (page in pages) {
      try { activity.startActivity(page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return status() }
      catch (error: Exception) { /* not this maker's phone, or not open to other apps: the next one */ }
    }
    throw IllegalStateException("activity_required")
  }

  /** WhatsApp on the number of a JewelOS call, remembered so the call WhatsApp shows is joined to it. */
  private fun whatsapp(command: JSONObject): JSONObject {
    val number = command.getString("number")
    require(Regex("^\\+[1-9][0-9]{7,14}$").matches(number)) { "command_rejected" }
    val activity = currentActivity() ?: throw IllegalStateException("activity_required")
    CallStore.startWhatsApp(context, command.getString("callId"), command.getString("store"), number, System.currentTimeMillis())
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + number.removePrefix("+")))
    try { activity.startActivity(intent) } catch (error: ActivityNotFoundException) { throw IllegalStateException("no_whatsapp") }
    return JSONObject().put("placed", "whatsapp").put("tracking", CallStore.whatsappEnabled(context) && WhatsAppCalls.accessGranted(context))
  }

  private fun upload(command: JSONObject): JSONObject {
    val entryId = command.getString("entryId")
    val recording = CallStore.find(context, entryId)?.optJSONObject("recording") ?: throw IllegalStateException("no_recording")
    val uri = Uri.parse(recording.getString("uri"))
    val url = command.getString("url")
    val mime = command.getString("mime")
    // Off the bridge thread; the page hears the result as calls.uploaded.
    Thread {
      val ok = CallDevice.upload(context, uri, url, mime)
      if (ok) CallStore.update(context, entryId) { it.put("uploaded", true) }
      CallsModule.emit(JSONObject().put("kind", "calls.uploaded").put("entryId", entryId).put("ok", ok))
    }.start()
    return JSONObject().put("started", true)
  }

  private fun ack(command: JSONObject): JSONObject {
    val ids = command.getJSONArray("entryIds")
    CallStore.ack(context, (0 until ids.length()).map { ids.getString(it) }.toSet())
    return status()
  }

  private fun defaultDialer(): String? = try { context.getSystemService(TelecomManager::class.java)?.defaultDialerPackage } catch (error: Exception) { null }

  fun status(): JSONObject = JSONObject()
    .put("incoming", CallStore.incomingEnabled(context))
    .put("whatsapp", CallStore.whatsappEnabled(context))
    .put("popup", CallStore.popupEnabled(context))
    .put("pending", CallStore.entries(context).length())
    // App 3 (owner 2026-12-21): whether the Phone app saves recordings, and whether it is Google's, which keeps them.
    .put("recorder", CallStore.recorderState(context))
    .put("recorder_confirmed", CallStore.recorderConfirmed(context))
    .put("google_dialer", defaultDialer()?.startsWith("com.google.android.dialer") == true)
    .put("access", JSONObject()
      .put("notifications", WhatsAppCalls.accessGranted(context))
      .put("overlay", CallPopup.canDraw(context))
      .put("popup_background", CallPopup.background(context)))
    .put("permissions", JSONObject()
      .put("call", CallDevice.granted(context, Manifest.permission.CALL_PHONE))
      .put("phone_state", CallDevice.granted(context, Manifest.permission.READ_PHONE_STATE))
      .put("call_log", CallDevice.granted(context, Manifest.permission.READ_CALL_LOG))
      .put("recordings", CallDevice.granted(context, CallDevice.audioPermission()))
      .put("contacts", CallDevice.granted(context, Manifest.permission.READ_CONTACTS)))

  companion object {
    /** How long the recorder's file is looked for after a call ends. */
    private const val RECORDING_WAIT_MS = 180_000L
    private val AUTOSTART_PAGES = listOf(
      "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
      "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
      "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
      "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager",
      "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
    )
    fun errorCode(error: Throwable): String =
      error.message?.takeIf { it in setOf("activity_required", "no_dialer", "unknown_entry", "no_recording", "no_whatsapp", "permission_denied") } ?: "command_rejected"
  }
}

class CallsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(CallsModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
