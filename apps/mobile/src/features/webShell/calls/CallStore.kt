package com.jewelos.mobile.calls

import android.Manifest
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * The phone's own record of JewelOS calls (migration 0588), kept in app-private preferences so a call that ends while
 * the app is closed is reported the next time the page asks. Holds only what the page needs to report the call: the
 * JewelOS call id, the number, the times and the recording's content address. Never a session or a credential.
 *
 * States: a call placed from JewelOS is `active` until the phone goes idle again, then one entry of `entries`. An
 * incoming call is `ringing` until then, for caller ID and the popup only. Since app 3 (migration 0594) every other
 * call comes from Android's own call history (importHistory): outgoing, incoming, missed and rejected, each once.
 */
object CallStore {
  private const val PREFS = "jewelos_calls"
  /** Calls kept for the page (their recordings, the after-call form) once JewelOS has them; and calls still to be handed over. */
  private const val MAX_ENTRIES = 300
  private const val MAX_WAITING = 2_000
  private const val DAY = 86_400_000L
  /** How many history rows are taken at a time. */
  const val HISTORY_BATCH = 100
  private val lock = Any()

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun read(context: Context, key: String): JSONObject? = prefs(context).getString(key, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
  private fun write(context: Context, key: String, value: JSONObject?) {
    prefs(context).edit().apply { if (value == null) remove(key) else putString(key, value.toString()) }.apply()
  }

  /**
   * "Log all calls" (app 3: once allowed it stays on; the person cannot switch it off, owner 2026-12-21). The calls of
   * the last day before it was allowed are logged too, so the person sees today's calls at once.
   */
  fun incomingEnabled(context: Context): Boolean = prefs(context).getBoolean("incoming", false)
  fun enableIncoming(context: Context, now: Long) {
    val prefs = prefs(context)
    val edit = prefs.edit().putBoolean("incoming", true)
    if (!prefs.contains("logSince")) edit.putLong("logSince", now - DAY)
    edit.apply()
  }
  /** WhatsApp calls seen in WhatsApp's notifications (migration 0591). Stays on once allowed. */
  fun whatsappEnabled(context: Context): Boolean = prefs(context).getBoolean("whatsapp", false)
  fun enableWhatsapp(context: Context) { prefs(context).edit().putBoolean("whatsapp", true).apply() }
  /** JewelOS comes to the front when a call with a client ends, so its sheet is filled in at once (migration 0591). */
  fun popupEnabled(context: Context): Boolean = prefs(context).getBoolean("popup", false)
  fun enablePopup(context: Context) { prefs(context).edit().putBoolean("popup", true).apply() }
  /**
   * App 9: the after-call form is asked for after every call on an official SIM, also with a number JewelOS does not know
   * yet. Told by the page for the person signed in (`calls.form`: they may call and this phone has an official SIM), and
   * forgotten when they sign out. Without it only calls with known clients open the form.
   */
  fun setFormForEveryCall(context: Context, on: Boolean) { prefs(context).edit().putBoolean("formEveryCall", on).apply { if (!on) remove("openForm") }.apply() }
  fun formForEveryCall(context: Context): Boolean = prefs(context).getBoolean("formEveryCall", false) && CallSims.byNumber(context)
  /** Whether a call with this number opens the form when it ends. The SIM was checked before. */
  fun asksForForm(context: Context, number: String?): Boolean = formForEveryCall(context) || isClient(context, number)
  /** Xiaomi and Vivo: the person was taken to the maker's own pop-up permission (CallPopup.background). */
  fun backgroundPopupOpened(context: Context): Boolean = prefs(context).getBoolean("backgroundPopupOpened", false)
  fun confirmBackgroundPopup(context: Context) { prefs(context).edit().putBoolean("backgroundPopupOpened", true).apply() }
  /** "Add interaction" was pressed for the call that ended `at`: kept until the page takes it, ten minutes at most. */
  fun askForForm(context: Context, number: String?, at: Long) = write(context, "openForm", JSONObject().put("number", number ?: JSONObject.NULL).put("at", at))
  fun takeFormAsked(context: Context, now: Long): JSONObject? = synchronized(lock) {
    val asked = read(context, "openForm") ?: return@synchronized null
    write(context, "openForm", null)
    asked.takeIf { now - it.optLong("at") < 600_000 }
  }

  /**
   * Whether the phone's own call recorder saves recordings (owner 2026-12-21): "ok" once a recording was found, "missing"
   * after two answered calls in a row without one, else "unknown". Android has no way to ask the Phone app itself.
   */
  fun recorderState(context: Context): String {
    val prefs = prefs(context)
    return if (prefs.getInt("recorderMisses", 0) >= 2) "missing" else if (prefs.getBoolean("recorderFound", false)) "ok" else "unknown"
  }
  fun recorderConfirmed(context: Context): Boolean = prefs(context).getBoolean("recorderConfirmed", false)
  fun noteRecording(context: Context, found: Boolean) {
    val prefs = prefs(context)
    if (found) prefs.edit().putBoolean("recorderFound", true).putLong("recorderFoundAt", System.currentTimeMillis()).putInt("recorderMisses", 0).apply()
    else prefs.edit().putInt("recorderMisses", prefs.getInt("recorderMisses", 0) + 1).apply()
  }
  /** When a recording was last found (app 8); 0 when never. */
  fun recorderFoundAt(context: Context): Long = prefs(context).getLong("recorderFoundAt", 0L)
  /** The person was taken to the Phone app's call settings to switch auto recording on. */
  fun confirmRecorder(context: Context) { prefs(context).edit().putBoolean("recorderConfirmed", true).putInt("recorderMisses", 0).apply() }

  /** A call ended in the last half minute: Android may not have written it to its history yet. */
  fun recentlyIdle(context: Context, now: Long): Boolean = now - prefs(context).getLong("lastIdleAt", 0L) < 30_000

  fun entries(context: Context): JSONArray = synchronized(lock) {
    prefs(context).getString("entries", null)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: JSONArray()
  }

  fun saveEntries(context: Context, entries: JSONArray) = synchronized(lock) {
    // Oldest go first when the phone has more than it can keep; a call JewelOS does not have yet only when there are far too many.
    val kept = JSONArray()
    var extra = entries.length() - MAX_ENTRIES
    for (i in 0 until entries.length()) {
      val entry = entries.getJSONObject(i)
      if (extra > 0 && (entry.optBoolean("synced") || entries.length() - i > MAX_WAITING)) { extra--; continue }
      kept.put(entry)
    }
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

  // Handing calls over without a page (CallSync, app 6): `synced` once JewelOS has the call, `retryAt` after a refusal.

  /**
   * Calls by official number (app 7): a call the phone found by itself waits until its SIM is known, and goes up with it.
   * Calls placed with JewelOS's own Call button are the company's on any SIM.
   */
  private fun simKnown(context: Context, entry: JSONObject, sims: CallSims.Check, now: Long): Boolean {
    if (!CallSims.byNumber(context) || entry.optString("callId").isNotEmpty()) return true
    // Kept from before the rule: only an official SIM's goes up.
    entry.optString("sim").takeIf { it.isNotEmpty() }?.let { return if (it == "none") false else sims.decided(it) == true }
    // Seen ringing: its row of the history names the SIM a moment later. WhatsApp names none.
    if (entry.optBoolean("fromRinging") && !entry.has("logId") && !sims.allOffice && now - entry.optLong("endedAt") < 300_000) return false
    val key = sims.simOf(null) ?: ""
    if (key.isEmpty() && sims.takes(null) == null) return false
    entry.put("sim", key.ifEmpty { "none" })
    update(context, entry.getString("entryId")) { it.put("sim", entry.getString("sim")) }
    return key.isNotEmpty()
  }

  private fun isWaiting(entry: JSONObject): Boolean = !entry.optBoolean("synced") &&
    // A call placed from CRM V2 belongs to that CRM's own store: only its page hands it over.
    !(entry.optString("store") == "v2" && entry.optString("callId").isNotEmpty())

  fun waitingCount(context: Context): Int {
    val all = entries(context)
    // A personal SIM's call waits for nothing: the page forgets it.
    val sims = if (CallSims.byNumber(context)) CallSims.check(context) else null
    return (0 until all.length()).count { at -> all.getJSONObject(at).let { isWaiting(it) && (sims == null || it.optString("callId").isNotEmpty() || it.optString("sim").let { sim -> sim.isEmpty() || sims.decided(sim) == true }) } }
  }

  /**
   * Up to `limit` calls to hand over, newest first, as calls_phone_sync_v1 takes them. Calls that know their row of the
   * history go before all others, so JewelOS never takes another row for theirs.
   */
  fun waiting(context: Context, now: Long, limit: Int): JSONArray {
    val all = entries(context)
    val out = JSONArray()
    val sims = CallSims.check(context)
    for (entry in (all.length() - 1 downTo 0).map { all.getJSONObject(it) }.sortedBy { !it.has("logId") }) {
      if (out.length() >= limit) break
      if (!isWaiting(entry) || entry.optLong("retryAt") > now) continue
      if (!simKnown(context, entry, sims, now)) continue
      if (!entry.optBoolean("finalized")) {
        if (!finalize(context, entry, now)) continue
        update(context, entry.getString("entryId")) { stored -> for (key in entry.keys()) if (key != "synced") stored.put(key, entry.get(key)) }
      }
      val answered = !entry.isNull("answered") && entry.optBoolean("answered")
      val call = JSONObject().put("entry_id", entry.getString("entryId")).put("direction", entry.optString("direction")).put("phone", entry.optString("number"))
        .put("channel", entry.optString("channel").ifEmpty { "phone" })
        .put("started_at", CallSync.iso(entry.optLong("callStartedAt", entry.optLong("startedAt")))).put("ended_at", CallSync.iso(entry.optLong("endedAt")))
        .put("duration_seconds", entry.optInt("durationSeconds")).put("rejected", entry.optBoolean("rejected"))
        // The page looks for the recording and sends it; until then JewelOS does not call it missing.
        .put("recording_wait", answered && (!entry.optBoolean("recordingDone") || entry.has("recording")))
      if (!entry.isNull("answered")) call.put("answered", answered)
      entry.optString("callId").takeIf { it.isNotEmpty() }?.let { call.put("call_id", it) }
      entry.optString("logId").takeIf { it.isNotEmpty() }?.let { call.put("log_id", it) }
      entry.optString("sim").takeIf { it.isNotEmpty() }?.let { call.put("sim", it) }
      out.put(call)
    }
    return out
  }

  /** What the server said of each call: it has it, or it refused it (tried again later and later, at most every six hours). */
  fun markSent(context: Context, taken: Set<String>, refused: Set<String>, now: Long) = synchronized(lock) {
    if (taken.isEmpty() && refused.isEmpty()) return@synchronized
    val all = entries(context)
    for (i in 0 until all.length()) {
      val entry = all.getJSONObject(i)
      val id = entry.optString("entryId")
      if (id in taken) { entry.put("synced", true); entry.remove("retryAt"); entry.remove("refusals") }
      else if (id in refused) {
        val refusals = entry.optInt("refusals") + 1
        entry.put("refusals", refusals).put("retryAt", now + minOf(300_000L shl minOf(refusals - 1, 6), 21_600_000L))
      }
    }
    saveEntries(context, all)
  }

  /** Rows of the phone's history JewelOS does not have, also ones handed over before. */
  fun sendAgain(context: Context, rows: List<CallDevice.HistoryRow>) = synchronized(lock) {
    val all = entries(context)
    val sims = CallSims.check(context)
    val known = (0 until all.length()).map { all.getJSONObject(it) }.associateBy { it.optString("entryId") }
    for (row in rows) {
      val entry = known["l-" + row.id]
      if (entry == null) all.put(historyEntry(row, sims.simOf(row.account))) else { entry.put("synced", false); entry.remove("retryAt") }
    }
    saveEntries(context, all)
  }

  /** From when on this phone's calls are logged: a day before it was allowed. */
  fun logSince(context: Context, now: Long): Long = prefs(context).getLong("logSince", now - DAY)

  /** The call log's answer and talk time. False while Android has not written the call yet. */
  fun finalize(context: Context, entry: JSONObject, now: Long): Boolean {
    // A call from the history already has its answer.
    if (entry.optBoolean("fromHistory")) { entry.put("finalized", true); return true }
    val inbound = entry.optString("direction") == "inbound"
    val number = entry.optString("number")
    val started = entry.optLong("startedAt")
    val ended = entry.optLong("endedAt")
    val offhook = if (entry.isNull("offhookAt")) null else entry.optLong("offhookAt")
    val row = CallDevice.findLogRow(context, number, started - 60_000, ended + 60_000, inbound)
    if (row == null && now - ended < 20_000 && CallDevice.granted(context, Manifest.permission.READ_CALL_LOG)) return false
    val answered: Boolean? = row?.answered ?: if (inbound) offhook != null else null
    entry.put("callStartedAt", row?.startedAt ?: started)
    entry.put("durationSeconds", row?.durationSeconds ?: if (inbound && offhook != null) ((ended - offhook) / 1000).toInt().coerceAtLeast(0) else 0)
    entry.put("answered", answered ?: JSONObject.NULL)
    entry.put("rejected", row?.rejected ?: false)
    entry.put("finalized", true)
    return true
  }

  private fun historyEntry(row: CallDevice.HistoryRow, sim: String?): JSONObject = JSONObject().put("sim", sim ?: "")
    .put("entryId", "l-" + row.id)
    .put("direction", if (row.inbound) "inbound" else "outbound").put("number", row.number)
    .put("startedAt", row.startedAt).put("callStartedAt", row.startedAt)
    .put("endedAt", row.startedAt + row.durationSeconds * 1000L).put("durationSeconds", row.durationSeconds)
    .put("answered", row.answered).put("rejected", row.rejected).put("offhookAt", JSONObject.NULL).put("fromHistory", true)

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
      write(context, "ringing", JSONObject().put("number", number ?: "").put("at", now).put("client", isClient(context, number)))
    } else if (ringing.optString("number").isEmpty() && !number.isNullOrEmpty()) {
      write(context, "ringing", ringing.put("number", number).put("client", isClient(context, number)))
    }
    !number.isNullOrEmpty()
  }

  fun onOffhook(context: Context, now: Long) = synchronized(lock) {
    val active = read(context, "active")
    val ringing = read(context, "ringing")
    active?.let { if (!it.has("offhookAt")) write(context, "active", it.put("offhookAt", now)) }
    ringing?.let { if (!it.has("offhookAt")) write(context, "ringing", it.put("offhookAt", now)) }
    // A call dialled from the phone's own dialler: when it ends, its number is read from the history (migration 0595).
    if (active == null && ringing == null && !prefs(context).contains("dialledAt")) prefs(context).edit().putLong("dialledAt", now).apply()
  }

  /**
   * The call that ended. `popup`: "Add interaction" comes at once. `dialledAt`: the call started then and Android's history,
   * a moment later, tells its number, and whether it counts where that is not known yet. `placed`: from JewelOS itself.
   */
  data class Ended(val popup: Boolean, val dialledAt: Long? = null, val placed: Boolean = false, val number: String? = null, val seconds: Int? = null)

  /**
   * The page found that a number is a client's (migration 0595): JewelOS opens the moment a call with it ends, also
   * before the page is running. Only the last ten digits of up to 3000 numbers are kept, in app-private storage.
   */
  fun markClient(context: Context, number: String) = synchronized(lock) {
    read(context, "ringing")?.let { if (CallDevice.sameNumber(it.optString("number"), number)) write(context, "ringing", it.put("client", true)) }
    val key = number.filter { it.isDigit() }.takeLast(10)
    if (key.length < 7) return@synchronized
    val known = prefs(context).getString("clients", "") ?: ""
    if (known.split(',').contains(key)) return@synchronized
    val kept = (known.split(',').filter { it.isNotEmpty() } + key).takeLast(3000)
    prefs(context).edit().putString("clients", kept.joinToString(",")).apply()
  }

  fun isClient(context: Context, number: String?): Boolean {
    val key = (number ?: "").filter { it.isDigit() }.takeLast(10)
    return key.length >= 7 && (prefs(context).getString("clients", "") ?: "").split(',').contains(key)
  }

  /**
   * The phone is idle again. A JewelOS call becomes its entry; any other call is read from the history (app 3). `subscription`:
   * the SIM of the call where Android says it at once (app 9), so nobody waits for the history to know that it was the office's.
   */
  fun onIdle(context: Context, now: Long, subscription: Int? = null): Ended = synchronized(lock) {
    val prefs = prefs(context)
    val dialledAt = if (prefs.contains("dialledAt")) prefs.getLong("dialledAt", now) else null
    prefs.edit().putLong("lastIdleAt", now).remove("dialledAt").apply()
    val active = read(context, "active")
    if (active != null) {
      // An idle report from before the dialler connected is not the end of this call.
      if (!active.has("offhookAt") && now - active.optLong("dialedAt") < 30_000) return@synchronized Ended(false)
      closeActive(context, active, now)
      return@synchronized Ended(true, placed = true, number = active.optString("number").takeIf { it.isNotEmpty() })
    }
    // By official number: known at once when Android names the SIM, or when every SIM in the phone is an official one.
    val byNumber = CallSims.byNumber(context)
    val sims = if (byNumber) CallSims.check(context) else null
    val official = sims != null && (sims.allOffice || (subscription != null && sims.takes(subscription.toString()) == true))
    val ringing = read(context, "ringing")
      ?: return@synchronized Ended(dialledAt != null && official && formForEveryCall(context), dialledAt)
    write(context, "ringing", null)
    // The incoming call is handed over at once, from what the phone saw while it rang (owner 2026-12-22: the sheet the
    // moment the call ends). Android's history row of the same call comes a moment later and the server joins the two.
    val number = ringing.optString("number")
    val started0 = ringing.optLong("at", now)
    if (number.isNotEmpty() && incomingEnabled(context)) {
      val offhook = if (ringing.has("offhookAt")) ringing.optLong("offhookAt") else null
      val started = started0
      add(context, JSONObject()
        .put("entryId", "r-" + UUID.randomUUID()).put("direction", "inbound").put("number", number)
        .put("startedAt", started).put("callStartedAt", started).put("endedAt", now)
        .put("durationSeconds", if (offhook != null) ((now - offhook) / 1000).toInt().coerceAtLeast(0) else 0)
        .put("answered", offhook != null).put("rejected", false).put("offhookAt", offhook ?: JSONObject.NULL)
        .put("fromHistory", true).put("fromRinging", true))
    }
    // On a phone that also has a personal SIM, the history says first which SIM rang.
    if (byNumber && !official) return@synchronized Ended(false, started0)
    // Only an answered call asks for its form: a client's, or (app 9) any on a phone with official SIMs only.
    Ended((ringing.optBoolean("client") || formForEveryCall(context)) && ringing.has("offhookAt"), number = number.takeIf { it.isNotEmpty() },
      seconds = if (ringing.has("offhookAt")) ((now - ringing.optLong("offhookAt")) / 1000).toInt().coerceAtLeast(0) else null)
  }

  /** The history row of the newest outgoing call Android wrote since `since`, for the popup (migration 0595); by official number (app 7) also an answered incoming one, and only on an official SIM. */
  fun dialledCall(context: Context, since: Long): CallDevice.HistoryRow? {
    val byNumber = CallSims.byNumber(context)
    val sims = CallSims.check(context)
    return CallDevice.readHistory(context, -1L, since - 5_000, CallDevice.HISTORY_PEEK)
      ?.lastOrNull { !it.inbound || (byNumber && it.answered) }?.takeIf { sims.takes(it.account) == true && it.number.isNotEmpty() }
  }

  /**
   * Android's call history since the last row taken (migration 0594), as entries `l-<row id>`: every outgoing,
   * incoming, missed and rejected call, once each. A call placed from JewelOS or seen ringing is already its own entry:
   * the one row that is the same call is noted on it (`logId`) and skipped. A second row, also seconds later to the same
   * number (busy, dialled again), is another call. Returns whether more rows wait.
   */
  fun importHistory(context: Context, now: Long): Boolean = synchronized(lock) {
    if (!incomingEnabled(context)) return@synchronized false
    val prefs = prefs(context)
    val since = prefs.getLong("logSince", now - DAY)
    val lastId = prefs.getLong("logLastId", -1L)
    val rows = CallDevice.readHistory(context, lastId, since, HISTORY_BATCH) ?: return@synchronized false
    if (rows.isEmpty()) return@synchronized false
    // By official number (app 7): another SIM's call is never kept. Without word on whose SIM it is, the history waits.
    val sims = CallSims.check(context)
    val official = rows.map { sims.takes(it.account) }
    if (official.any { it == null }) return@synchronized false
    val all = entries(context)
    // Calls already handed over by themselves: placed from JewelOS, or seen ringing.
    val active = read(context, "active")
    val placed = (0 until all.length()).map { all.getJSONObject(it) }
      .filter { it.optString("channel") != "whatsapp" && (it.optString("callId").isNotEmpty() || it.optBoolean("fromRinging")) } + listOfNotNull(active)
    fun startOf(call: JSONObject) = call.optLong("startedAt", call.optLong("dialedAt"))
    var maxId = lastId
    for ((at, row) in rows.withIndex()) {
      maxId = maxOf(maxId, row.id)
      if (row.number.isEmpty()) continue // a hidden number: nothing to log it by
      val same = placed.filter { !it.has("logId") && (it.optString("direction", "outbound") == "inbound") == row.inbound &&
          CallDevice.sameNumber(it.optString("number"), row.number) && Math.abs(row.startedAt - startOf(it)) < 180_000 }
        .minByOrNull { Math.abs(row.startedAt - startOf(it)) }
      if (same == null) { if (official[at] == true) all.put(historyEntry(row, sims.simOf(row.account))); continue }
      same.put("sim", if (official[at] == true) sims.simOf(row.account) ?: "" else "none")
      same.put("logId", "l-" + row.id)
      // JewelOS has the call already: it is told which row it is.
      if (same.optBoolean("synced")) same.put("synced", false)
      if (same === active) write(context, "active", active)
    }
    // Seen ringing, but on a personal SIM: forgotten.
    val kept = JSONArray()
    for (i in 0 until all.length()) all.getJSONObject(i).let { if (!(it.optString("sim") == "none" && it.optString("callId").isEmpty())) kept.put(it) }
    saveEntries(context, kept)
    CallSims.noteUnmatched(context, sims.unmatched)
    prefs.edit().putLong("logLastId", maxId).apply()
    rows.size >= HISTORY_BATCH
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
      .put("offhookAt", if (active.has("offhookAt")) active.optLong("offhookAt") else JSONObject.NULL)
      .apply { active.optString("logId").takeIf { it.isNotEmpty() }?.let { put("logId", it) } })
  }
}
