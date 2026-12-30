package com.jewelos.mobile.calls

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.CallLog
import android.provider.MediaStore
import java.net.HttpURLConnection
import java.net.URL

/**
 * What Android knows about a call that ended: the call log's answer and talk time, and the file the phone's own call
 * recorder saved. Android 10 and later do not let an app record calls itself, so, like Runo and TeleCRM, JewelOS uses
 * the phone's built-in recorder (Samsung, Xiaomi, OnePlus, Oppo, Vivo, Realme and others save it as an audio file).
 * The Google Phone app keeps its recordings to itself: those phones report calls without a recording.
 */
object CallDevice {
  data class LogRow(val startedAt: Long, val durationSeconds: Int, val answered: Boolean, val rejected: Boolean = false)
  data class Recording(val uri: Uri, val name: String, val mime: String, val bytes: Long)

  private const val MAX_RECORDING_BYTES = 52_428_800L

  fun granted(context: Context, permission: String): Boolean =
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  fun audioPermission(): String =
    if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE

  private fun digits(value: String?): String = (value ?: "").filter { it.isDigit() }

  /** Two numbers are the same when their last 10 digits are (+91 98200 12345 and 09820012345). */
  fun sameNumber(left: String?, right: String?): Boolean {
    val a = digits(left).takeLast(10)
    val b = digits(right).takeLast(10)
    return a.length >= 7 && a == b
  }

  /** The call log row of this call: same number, started in the window, newest first. Null without permission. */
  fun findLogRow(context: Context, number: String, from: Long, to: Long, inbound: Boolean): LogRow? {
    if (!granted(context, Manifest.permission.READ_CALL_LOG)) return null
    val projection = arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE)
    return try {
      context.contentResolver.query(CallLog.Calls.CONTENT_URI, projection,
        "${CallLog.Calls.DATE} >= ? AND ${CallLog.Calls.DATE} <= ?", arrayOf(from.toString(), to.toString()),
        "${CallLog.Calls.DATE} DESC")?.use { cursor ->
        while (cursor.moveToNext()) {
          if (!sameNumber(cursor.getString(0), number)) continue
          val type = cursor.getInt(3)
          val outgoing = type == CallLog.Calls.OUTGOING_TYPE
          if (outgoing == inbound) continue
          val duration = cursor.getLong(2).toInt().coerceIn(0, 86_400)
          val answered = when (type) {
            CallLog.Calls.OUTGOING_TYPE -> duration > 0
            CallLog.Calls.INCOMING_TYPE -> true
            else -> false // missed, rejected, blocked, voicemail
          }
          // Rejected by the person: missed and rejected in Calls (migration 0592).
          return LogRow(cursor.getLong(1), duration, answered, type == CallLog.Calls.REJECTED_TYPE)
        }
        null
      }
    } catch (error: SecurityException) { null }
  }

  /** One row of Android's call history (migration 0594). */
  /** Rows read to find the number of the call that just ended. */
  const val HISTORY_PEEK = 20

  data class HistoryRow(val id: Long, val number: String, val startedAt: Long, val durationSeconds: Int, val type: Int,
    /** The phone account of the call: which SIM (CallSims). */ val account: String? = null) {
    val inbound: Boolean get() = type != CallLog.Calls.OUTGOING_TYPE
    val answered: Boolean get() = when (type) {
      CallLog.Calls.OUTGOING_TYPE -> durationSeconds > 0
      CallLog.Calls.INCOMING_TYPE -> true
      else -> false // missed, rejected, blocked, voicemail, answered on another device
    }
    val rejected: Boolean get() = type == CallLog.Calls.REJECTED_TYPE || type == CallLog.Calls.BLOCKED_TYPE
  }

  /**
   * The phone's call history after row `afterId` (oldest first, at most `limit` rows), never older than `since`. Row
   * ids only grow, so a call written late (a long call that started earlier) is still read. Null without permission.
   */
  fun readHistory(context: Context, afterId: Long, since: Long, limit: Int): List<HistoryRow>? {
    if (!granted(context, Manifest.permission.READ_CALL_LOG)) return null
    val projection = arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.PHONE_ACCOUNT_ID)
    val uri = CallLog.Calls.CONTENT_URI.buildUpon().appendQueryParameter(CallLog.Calls.LIMIT_PARAM_KEY, limit.toString()).build()
    return try {
      context.contentResolver.query(uri, projection,
        "${CallLog.Calls._ID} > ? AND ${CallLog.Calls.DATE} >= ?", arrayOf(afterId.toString(), since.toString()),
        "${CallLog.Calls._ID} ASC")?.use { cursor ->
        val rows = ArrayList<HistoryRow>()
        while (cursor.moveToNext() && rows.size < limit) {
          rows.add(HistoryRow(cursor.getLong(0), cursor.getString(1)?.trim().orEmpty(), cursor.getLong(2),
            cursor.getLong(3).toInt().coerceIn(0, 86_400), cursor.getInt(4), cursor.getString(5)))
        }
        rows
      } ?: emptyList()
    } catch (error: SecurityException) { null }
  }

  /** The newest rows of the phone's call history since `since` (at most `limit`), to compare with JewelOS. Null without permission. */
  fun recentHistory(context: Context, since: Long, limit: Int): List<HistoryRow>? {
    if (!granted(context, Manifest.permission.READ_CALL_LOG)) return null
    val projection = arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.PHONE_ACCOUNT_ID)
    return try {
      context.contentResolver.query(CallLog.Calls.CONTENT_URI, projection, "${CallLog.Calls.DATE} >= ?", arrayOf(since.toString()), "${CallLog.Calls.DATE} DESC")?.use { cursor ->
        val rows = ArrayList<HistoryRow>()
        while (rows.size < limit && cursor.moveToNext()) {
          rows.add(HistoryRow(cursor.getLong(0), cursor.getString(1)?.trim().orEmpty(), cursor.getLong(2), cursor.getLong(3).toInt().coerceIn(0, 86_400), cursor.getInt(4), cursor.getString(5)))
        }
        rows
      } ?: emptyList()
    } catch (error: SecurityException) { null }
  }

  /** The audio type the call-recordings bucket takes, or null for anything else. */
  fun recordingMime(name: String, reported: String?): String? {
    val byName = when (name.substringAfterLast('.', "").lowercase()) {
      "m4a", "mp4" -> "audio/mp4"
      "mp3" -> "audio/mpeg"
      "aac" -> "audio/aac"
      "amr", "awb" -> "audio/amr"
      "3gp", "3gpp" -> "audio/3gpp"
      "ogg" -> "audio/ogg"
      "opus" -> "audio/opus"
      "wav" -> "audio/wav"
      "webm" -> "audio/webm"
      else -> null
    }
    val type = (reported ?: "").lowercase()
    return when {
      type in setOf("audio/mpeg", "audio/mp4", "audio/aac", "audio/amr", "audio/3gpp", "audio/ogg", "audio/opus", "audio/wav", "audio/webm") -> type
      type == "audio/x-m4a" || type == "audio/m4a" || type == "audio/mp4a-latm" -> "audio/mp4"
      type == "audio/amr-wb" -> "audio/amr"
      type == "audio/x-wav" -> "audio/wav"
      else -> byName
    }
  }

  /**
   * How likely a file is this call's recording: in a call-recording folder, a name with the number, or the word
   * "record". Zero is never chosen, so music and voice notes saved during a call are left alone.
   */
  fun recordingScore(folderAndName: String, number: String): Int {
    val text = folderAndName.lowercase()
    var score = 0
    if (text.contains("call")) score += 2
    if (text.contains("record")) score += 1
    val last = digits(number).takeLast(7)
    if (last.length == 7 && digits(folderAndName).contains(last)) score += 4
    if (text.contains("whatsapp") || text.contains("voice note") || text.contains("telegram")) score = 0
    return score
  }

  /** The phone recorder's file for a call between `from` and `to` (milliseconds), or null. */
  fun findRecording(context: Context, number: String, from: Long, to: Long): Recording? {
    if (!granted(context, audioPermission())) return null
    val base = if (Build.VERSION.SDK_INT >= 29) MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL) else MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    val folderColumn = if (Build.VERSION.SDK_INT >= 29) MediaStore.MediaColumns.RELATIVE_PATH else @Suppress("DEPRECATION") MediaStore.MediaColumns.DATA
    val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE,
      MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, folderColumn)
    // Seconds. A recorder may stamp the file when the call starts and update it when it ends.
    val startSeconds = (from - 30_000) / 1000
    val endSeconds = (to + 180_000) / 1000
    var best: Pair<Int, Long>? = null
    var chosen: Recording? = null
    try {
      context.contentResolver.query(base, projection,
        "${MediaStore.MediaColumns.DATE_MODIFIED} >= ? AND ${MediaStore.MediaColumns.DATE_ADDED} <= ?",
        arrayOf(startSeconds.toString(), endSeconds.toString()), null)?.use { cursor ->
        while (cursor.moveToNext()) {
          val name = cursor.getString(1) ?: continue
          val bytes = cursor.getLong(2)
          if (bytes <= 0 || bytes > MAX_RECORDING_BYTES) continue
          val mime = recordingMime(name, cursor.getString(3)) ?: continue
          val score = recordingScore((cursor.getString(5) ?: "") + "/" + name, number)
          if (score == 0) continue
          val distance = kotlin.math.abs(cursor.getLong(4) * 1000 - to)
          val current = best
          if (current == null || score > current.first || (score == current.first && distance < current.second)) {
            best = Pair(score, distance)
            chosen = Recording(ContentUris.withAppendedId(base, cursor.getLong(0)), name, mime, bytes)
          }
        }
      }
    } catch (error: SecurityException) { return null }
    return chosen
  }

  /** Sends the file to a one-time storage upload address. True when storage took it. */
  fun upload(context: Context, uri: Uri, url: String, mime: String): Boolean {
    val connection = (URL(url).openConnection() as HttpURLConnection)
    return try {
      connection.requestMethod = "PUT"
      connection.doOutput = true
      connection.connectTimeout = 20_000
      connection.readTimeout = 120_000
      connection.setRequestProperty("Content-Type", mime)
      connection.setRequestProperty("x-upsert", "false")
      connection.setChunkedStreamingMode(64 * 1024)
      val input = context.contentResolver.openInputStream(uri) ?: return false
      input.use { source -> connection.outputStream.use { target -> source.copyTo(target, 64 * 1024) } }
      connection.responseCode in 200..299
    } catch (error: Exception) {
      false
    } finally {
      connection.disconnect()
    }
  }
}
