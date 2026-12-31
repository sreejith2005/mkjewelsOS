package com.jewelos.mobile.calls

import android.Manifest
import android.content.Context
import android.os.PowerManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Hands the phone's calls to JewelOS by itself (app 6, migration 0657): every call within a minute of its end, without a
 * page being open. It runs in AlertsService, after each call, on the 15-minute alarm and after a restart, and proves
 * itself with the phone's own device id and secret, like the alerts: the app never holds the person's session.
 *
 * Nothing about a call leaves the phone before the server has said that this phone's calls are taken (`take`); until
 * then, and for people whose calls are not taken, only the state of the phone is sent. Calls stay on the phone until
 * the page has taken them too, because only the page can send their recordings and open the after-call form.
 *
 * Since app 7 (migration 0665) it also says which SIMs the phone has and which SIM each call was on, and learns whose they
 * are: when the company takes calls by official number, calls on any other SIM are left out here (CallSims).
 *
 * Once an hour the phone's call history of the last three days is compared with JewelOS and what is not there goes up again.
 */
object CallSync {
  /** Kept in step with CALLS_BRIDGE_VERSION (webShellBridge.ts). */
  const val APP_VERSION = 9
  private const val PREFS = "jewelos_call_sync"
  private const val BATCH = 25
  private const val MINUTE = 60_000L
  private const val SAY_EVERY = 5 * MINUTE
  private const val COMPARE_EVERY = 60 * MINUTE
  private const val COMPARE_AGAIN = 2 * MINUTE
  private const val COMPARE_DAYS = 3 * 86_400_000L
  private const val COMPARE_ROWS = 500
  /** One round at a time. Held while the network is waited for, so nothing the page asks for may take it. */
  private val lock = Any()
  /** For what was learned about the person: held for a moment only. */
  private val memory = Any()
  /** Counts sign-ins and sign-outs: an answer asked for before one is about the person before. */
  @Volatile private var era = 0
  private class Turn(val device: Alerts.Device, val era: Int)

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /**
   * A sign-in or sign-out: what the server said was about the person before. Called after the new registration is saved.
   * Never waits for a round (before app 8 it did: on a slow connection every request of the page waited behind it, and
   * the page said "The phone did not answer").
   */
  fun forget(context: Context) = synchronized(memory) { era++; CallSims.forget(context); prefs(context).edit().clear().commit() }

  /** For Call Diagnostics (app 8): when calls last went up, and the last failure as a short code. */
  fun health(context: Context): JSONObject {
    val prefs = prefs(context)
    val time = { key: String -> prefs.getLong(key, 0L).takeIf { it > 0 } ?: JSONObject.NULL }
    return JSONObject().put("on", prefs.getBoolean("take", false)).put("ok_at", time("saidAt")).put("error", prefs.getString("errorCode", null) ?: JSONObject.NULL).put("error_at", time("errorAt"))
  }

  /** The person just said which SIM is the official one (app 7): the server is asked in the next round, not in five minutes. */
  fun askAgain(context: Context) { prefs(context).edit().putLong("saidAt", 0L).putLong("compareAt", 0L).remove("pauseUntil").apply() }

  fun run(context: Context) {
    synchronized(lock) {
      // The era first: a sign-in between the two makes this round's answers void, never the new person's.
      val now = era
      val turn = Turn(Alerts.device(context) ?: return, now)
      // The phone may go back to sleep right after a call: a moment is enough to send it.
      val wake = try {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jewelos:calls").apply { setReferenceCounted(false); acquire(MINUTE) }
      } catch (error: Exception) { null }
      try { round(context, turn) }
      catch (error: Exception) {
        // No network, or an unreadable answer: the next round tries again.
        failed(context, turn, when (error) {
          is java.net.SocketTimeoutException -> "timeout"
          is java.net.UnknownHostException, is java.net.ConnectException, is java.net.NoRouteToHostException, is java.net.SocketException, is javax.net.ssl.SSLException -> "no_network"
          is SecurityException -> "not_allowed"
          is org.json.JSONException -> "unreadable_answer"
          else -> "failed"
        })
      }
      finally { try { wake?.release() } catch (error: Exception) { /* already over */ } }
    }
  }

  private fun failed(context: Context, turn: Turn, code: String) = synchronized(memory) {
    if (turn.era == era) prefs(context).edit().putString("errorCode", code).putLong("errorAt", System.currentTimeMillis()).apply()
  }

  private fun round(context: Context, turn: Turn) {
    val prefs = prefs(context)
    val now = System.currentTimeMillis()
    val pause = prefs.getLong("pauseUntil", 0L) - now
    if (pause in 1..COMPARE_EVERY) return
    val state = state(context)
    val said = prefs.getLong("saidAt", 0L)
    var due = now - said >= SAY_EVERY || said > now || prefs.getString("said", null) != state.toString()
    if (!prefs.getBoolean("take", false)) {
      if (!due || !send(context, turn, state, JSONArray(), null) || !prefs.getBoolean("take", false)) return
      due = false
    }
    if (sendWaiting(context, turn, state) ?: return) due = false
    val compareAt = prefs.getLong("compareAt", 0L)
    if (state.optBoolean("call_log") && state.optBoolean("logging") && (now >= compareAt || compareAt - now > COMPARE_EVERY)) {
      if (!compare(context, turn, state, now)) return
      due = false
    }
    if (due) send(context, turn, state, JSONArray(), null)
  }

  /** Every call not handed over yet, newest first. True when some were sent, null when the server could not be asked or no longer takes them. */
  private fun sendWaiting(context: Context, turn: Turn, state: JSONObject): Boolean? {
    var rounds = 0
    while (CallStore.importHistory(context, System.currentTimeMillis()) && rounds < 50) rounds++
    var sent = false
    for (i in 0 until 80) {
      val batch = CallStore.waiting(context, System.currentTimeMillis(), BATCH)
      if (batch.length() == 0) return sent
      if (!send(context, turn, state, batch, null) || !prefs(context).getBoolean("take", false)) return null
      sent = true
    }
    return sent
  }

  /** The phone's own list beside JewelOS's: calls that are not there are sent again at once, and looked at again in two minutes. */
  private fun compare(context: Context, turn: Turn, state: JSONObject, now: Long): Boolean {
    val rows = CallDevice.recentHistory(context, maxOf(CallStore.logSince(context, now), now - COMPARE_DAYS), COMPARE_ROWS)
      ?.filter { it.number.isNotEmpty() && it.startedAt + it.durationSeconds * 1000L < now - MINUTE } ?: return true
    val list = JSONArray()
    // By official number: only the official SIM's calls are named to the server.
    val sims = CallSims.check(context)
    val mine = rows.filter { sims.takes(it.account) == true }
    for (row in mine) list.put(JSONObject().put("id", "l-" + row.id).put("phone", row.number).put("direction", if (row.inbound) "inbound" else "outbound").put("started_at", iso(row.startedAt)))
    val answer = post(context, turn, state, JSONArray(), list) ?: return false
    val need = answer.optJSONArray("need") ?: JSONArray()
    val ids = (0 until need.length()).map { need.getString(it) }.toSet()
    prefs(context).edit().putLong("compareAt", now + if (ids.isEmpty()) COMPARE_EVERY else COMPARE_AGAIN).apply()
    if (ids.isEmpty()) return true
    CallStore.sendAgain(context, mine.filter { "l-" + it.id in ids })
    return sendWaiting(context, turn, state) != null
  }

  /** What JewelOS needs to know about the phone to say why calls do not come. */
  private fun state(context: Context): JSONObject = JSONObject()
    .put("app", APP_VERSION)
    .put("call_log", CallDevice.granted(context, Manifest.permission.READ_CALL_LOG) && CallDevice.granted(context, Manifest.permission.READ_PHONE_STATE))
    .put("logging", CallStore.incomingEnabled(context))
    .put("battery", Alerts.batteryUnrestricted(context))
    .put("sims", CallSims.json(CallSims.list(context) ?: emptyList()))
    .put("unmatched", CallSims.unmatched(context))

  private fun send(context: Context, turn: Turn, state: JSONObject, entries: JSONArray, check: JSONArray?): Boolean = post(context, turn, state, entries, check) != null

  private fun post(context: Context, turn: Turn, state: JSONObject, entries: JSONArray, check: JSONArray?): JSONObject? {
    val device = turn.device
    val prefs = prefs(context)
    val status = JSONObject(state.toString()).put("waiting", CallStore.waitingCount(context))
    val body = JSONObject().put("p_device_id", device.deviceId).put("p_secret", device.secret).put("p_status", status).put("p_entries", entries).put("p_check", check ?: JSONObject.NULL)
    var connection: HttpURLConnection? = null
    try {
      connection = (URL("${device.url}/rest/v1/rpc/calls_phone_sync_v1").openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 15_000
        readTimeout = 30_000
        doOutput = true
        setRequestProperty("apikey", device.anonKey)
        setRequestProperty("Authorization", "Bearer ${device.anonKey}")
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
      }
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val code = connection.responseCode
      val now = System.currentTimeMillis()
      if (code !in 200..299) {
        // Refused or not ready: asked again after a pause that grows to a quarter of an hour. Whether the phone is still
        // signed in is decided by the alerts' own question (Alerts.poll).
        synchronized(memory) {
          if (turn.era != era) return null
          val failures = minOf(prefs.getInt("failures", 0) + 1, 5)
          prefs.edit().putInt("failures", failures).putLong("pauseUntil", now + minOf(MINUTE shl (failures - 1), 15 * MINUTE)).apply()
        }
        failed(context, turn, "server_$code")
        return null
      }
      val answer = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
      val results = answer.optJSONArray("results") ?: JSONArray()
      val taken = HashSet<String>(); val refused = HashSet<String>()
      for (i in 0 until results.length()) { val result = results.getJSONObject(i); (if (result.optBoolean("ok")) taken else refused).add(result.optString("entry_id")) }
      CallStore.markSent(context, taken, refused, now)
      synchronized(memory) {
        // Another person signed in while this was on its way: the answer was about the one before.
        if (turn.era != era) return null
        CallSims.remember(context, answer)
        prefs.edit().putBoolean("take", answer.optBoolean("take")).putString("said", state.toString()).putLong("saidAt", now).putInt("failures", 0).remove("pauseUntil").remove("errorCode").remove("errorAt").commit()
      }
      return answer
    } finally {
      connection?.disconnect()
    }
  }

  fun iso(at: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(at))
}
