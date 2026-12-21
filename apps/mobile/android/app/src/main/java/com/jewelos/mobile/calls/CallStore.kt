package com.jewelos.mobile.calls

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * The phone's own record of JewelOS calls (migration 0588), kept in app-private preferences so a call that ends while
 * the app is closed is reported the next time the page asks. Holds only what the page needs to report the call: the
 * JewelOS call id, the number, the times and the recording's content address. Never a session or a credential.
 *
 * States: a call placed from JewelOS is `active` until the phone goes idle again; an incoming call (only when the
 * person switched incoming calls on) is `ringing` until then. Either becomes one entry of `entries`.
 */
object CallStore {
  private const val PREFS = "jewelos_calls"
  private const val MAX_ENTRIES = 200
  private val lock = Any()

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun read(context: Context, key: String): JSONObject? = prefs(context).getString(key, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
  private fun write(context: Context, key: String, value: JSONObject?) {
    prefs(context).edit().apply { if (value == null) remove(key) else putString(key, value.toString()) }.apply()
  }

  fun incomingEnabled(context: Context): Boolean = prefs(context).getBoolean("incoming", false)
  fun setIncomingEnabled(context: Context, on: Boolean) { prefs(context).edit().putBoolean("incoming", on).apply() }
  /** WhatsApp calls seen in WhatsApp's notifications (migration 0591). */
  fun whatsappEnabled(context: Context): Boolean = prefs(context).getBoolean("whatsapp", false)
  fun setWhatsappEnabled(context: Context, on: Boolean) { prefs(context).edit().putBoolean("whatsapp", on).apply() }
  /** JewelOS comes to the front when a call with a client ends, so its sheet is filled in at once (migration 0591). */
  fun popupEnabled(context: Context): Boolean = prefs(context).getBoolean("popup", false)
  fun setPopupEnabled(context: Context, on: Boolean) { prefs(context).edit().putBoolean("popup", on).apply() }

  fun entries(context: Context): JSONArray = synchronized(lock) {
    prefs(context).getString("entries", null)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: JSONArray()
  }

  fun saveEntries(context: Context, entries: JSONArray) = synchronized(lock) {
    // Oldest go first when the phone has more than it can keep.
    val kept = JSONArray()
    val start = maxOf(0, entries.length() - MAX_ENTRIES)
    for (i in start until entries.length()) kept.put(entries.getJSONObject(i))
    prefs(context).edit().putString("entries", kept.toString()).apply()
  }

  fun update(context: Context, entryId: String, change: (JSONObject) -> Unit) = synchronized(lock) {
    val all = entries(context)
    for (i in 0 until all.length()) {
      val entry = all.getJSONObject(i)
      if (entry.optString("entryId") == entryId) { change(entry); break }
    }
    saveEntries(context, all)
  }

  fun find(context: Context, entryId: String): JSONObject? = synchronized(lock) {
    val all = entries(context)
    (0 until all.length()).map { all.getJSONObject(it) }.firstOrNull { it.optString("entryId") == entryId }
  }

  fun ack(context: Context, ids: Set<String>) = synchronized(lock) {
    val all = entries(context)
    val kept = JSONArray()
    for (i in 0 until all.length()) { val entry = all.getJSONObject(i); if (entry.optString("entryId") !in ids) kept.put(entry) }
    saveEntries(context, kept)
  }

  fun add(context: Context, entry: JSONObject) = synchronized(lock) {
    val all = entries(context)
    for (i in 0 until all.length()) if (all.getJSONObject(i).optString("entryId") == entry.optString("entryId")) return@synchronized
    all.put(entry)
    saveEntries(context, all)
  }

  /** A call placed from JewelOS. A previous one that never connected is closed first, so the page hears of it. */
  fun startOutgoing(context: Context, callId: String, store: String, number: String, now: Long) = synchronized(lock) {
    read(context, "active")?.let { closeActive(context, it, now) }
    write(context, "ringing", null)
    write(context, "active", JSONObject().put("callId", callId).put("store", store).put("number", number).put("dialedAt", now))
  }

  /** Returns true when an incoming call is being followed (for caller ID). */
  fun onRinging(context: Context, number: String?, now: Long): Boolean = synchronized(lock) {
    if (read(context, "active") != null || !incomingEnabled(context)) return@synchronized false
    val ringing = read(context, "ringing")
    if (ringing == null) {
      write(context, "ringing", JSONObject().put("number", number ?: "").put("at", now))
    } else if (ringing.optString("number").isEmpty() && !number.isNullOrEmpty()) {
      write(context, "ringing", ringing.put("number", number))
    }
    !number.isNullOrEmpty()
  }

  fun onOffhook(context: Context, now: Long) = synchronized(lock) {
    val active = read(context, "active")
    val ringing = read(context, "ringing")
    active?.let { if (!it.has("offhookAt")) write(context, "active", it.put("offhookAt", now)) }
    ringing?.let { if (!it.has("offhookAt")) write(context, "ringing", it.put("offhookAt", now)) }
    // Off the hook with nothing ringing and no JewelOS call: a call dialled from the phone's own dialler (migration
    // 0592). Followed only with "Log all calls" on; its number comes from the call log when it ends.
    if (active == null && ringing == null && incomingEnabled(context) && read(context, "dialler") == null) {
      write(context, "dialler", JSONObject().put("at", now))
    }
  }

  /** What ended when the phone went idle: an entry was added, and whether JewelOS should come to the front for it. */
  data class Ended(val added: Boolean, val popup: Boolean)

  /** The page found that the ringing number is a client: JewelOS opens when the call ends (migration 0591). */
  fun markRinging(context: Context, number: String) = synchronized(lock) {
    read(context, "ringing")?.let { if (CallDevice.sameNumber(it.optString("number"), number)) write(context, "ringing", it.put("client", true)) }
  }

  /** The phone is idle again: the followed call ended. */
  fun onIdle(context: Context, now: Long): Ended = synchronized(lock) {
    val active = read(context, "active")
    if (active != null) {
      // An idle report from before the dialler connected is not the end of this call.
      if (!active.has("offhookAt") && now - active.optLong("dialedAt") < 30_000) return@synchronized Ended(false, false)
      closeActive(context, active, now)
      return@synchronized Ended(true, true)
    }
    val dialler = read(context, "dialler")
    if (dialler != null) {
      write(context, "dialler", null)
      add(context, JSONObject()
        .put("entryId", "d-" + UUID.randomUUID().toString().replace("-", ""))
        .put("direction", "outbound").put("number", "").put("dialler", true)
        .put("startedAt", dialler.optLong("at")).put("endedAt", now).put("offhookAt", dialler.optLong("at")))
      return@synchronized Ended(true, false)
    }
    val ringing = read(context, "ringing") ?: return@synchronized Ended(false, false)
    write(context, "ringing", null)
    // Every call is kept (migration 0592); a number the ringing did not carry is read from the call log when it ends.
    val number = ringing.optString("number")
    add(context, JSONObject()
      .put("entryId", "i-" + UUID.randomUUID().toString().replace("-", ""))
      .put("direction", "inbound").put("number", number)
      .put("startedAt", ringing.optLong("at")).put("endedAt", now)
      .put("offhookAt", if (ringing.has("offhookAt")) ringing.optLong("offhookAt") else JSONObject.NULL))
    // Only a client's call that was answered asks for its sheet.
    Ended(true, ringing.optBoolean("client") && ringing.has("offhookAt"))
  }

  /** A WhatsApp call placed from JewelOS: its number, for a call WhatsApp shows by the contact's name. */
  fun startWhatsApp(context: Context, callId: String, store: String, number: String, now: Long) = synchronized(lock) {
    write(context, "waIntent", JSONObject().put("callId", callId).put("store", store).put("number", number).put("at", now))
  }

  /** The WhatsApp call placed from JewelOS in the last 30 minutes, taken once. */
  fun takeWhatsAppIntent(context: Context, now: Long): JSONObject? = synchronized(lock) {
    val intent = read(context, "waIntent") ?: return@synchronized null
    write(context, "waIntent", null)
    if (now - intent.optLong("at") > 30 * 60_000) null else intent
  }

  /** WhatsApp calls followed by their notification key while they last. */
  fun whatsAppCall(context: Context, key: String): JSONObject? = synchronized(lock) { read(context, "wa_active")?.optJSONObject(key) }

  fun putWhatsAppCall(context: Context, key: String, call: JSONObject?) = synchronized(lock) {
    val all = read(context, "wa_active") ?: JSONObject()
    if (call == null) all.remove(key) else all.put(key, call)
    // A call older than six hours never got its end: dropped.
    val now = System.currentTimeMillis()
    for (other in all.keys().asSequence().toList()) if (now - (all.optJSONObject(other)?.optLong("startedAt") ?: 0L) > 6 * 3_600_000L) all.remove(other)
    write(context, "wa_active", all)
  }

  /** The last WhatsApp call that ended (who and when), so WhatsApp's own missed-call notice is not a second call. */
  fun lastWhatsAppEnd(context: Context): JSONObject? = read(context, "wa_last")
  fun setLastWhatsAppEnd(context: Context, title: String, now: Long) = write(context, "wa_last", JSONObject().put("title", title).put("at", now))

  private fun closeActive(context: Context, active: JSONObject, now: Long) {
    write(context, "active", null)
    add(context, JSONObject()
      .put("entryId", "o-" + active.optString("callId").replace("-", ""))
      .put("callId", active.optString("callId")).put("store", active.optString("store"))
      .put("direction", "outbound").put("number", active.optString("number"))
      .put("startedAt", active.optLong("dialedAt")).put("endedAt", now)
      .put("offhookAt", if (active.has("offhookAt")) active.optLong("offhookAt") else JSONObject.NULL))
  }
}
