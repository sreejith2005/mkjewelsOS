package com.jewelos.mobile.recorder

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** The last 50 things that happened to the recorder, as a fixed code and a time. Never audio, words, names or credentials. */
object RecorderLog {
  private const val LIMIT = 50
  private val CODE = Regex("[a-z_]{1,40}")
  private fun store(context: Context) = context.getSharedPreferences("jewelos-recorder-log", Context.MODE_PRIVATE)
  @Synchronized fun add(context: Context, code: String) {
    // A log that cannot be written never disturbs a recording.
    try {
      if (!CODE.matches(code)) return
      val lines = store(context).getString("events", "")!!.split('\n').filter { it.isNotEmpty() }
      store(context).edit().putString("events", (lines + "${System.currentTimeMillis()} $code").takeLast(LIMIT).joinToString("\n")).apply()
    } catch (_: Exception) {}
  }
  @Synchronized fun read(context: Context): JSONObject {
    val events = JSONArray()
    try {
      for (line in store(context).getString("events", "")!!.split('\n')) {
        val at = line.substringBefore(' ').toLongOrNull() ?: continue
        events.put(JSONObject().put("at", at).put("code", line.substringAfter(' ')))
      }
    } catch (_: Exception) {}
    return JSONObject().put("kind", "recorder.events").put("events", events)
  }
}
