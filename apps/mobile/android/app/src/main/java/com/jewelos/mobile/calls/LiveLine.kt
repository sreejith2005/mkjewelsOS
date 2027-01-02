package com.jewelos.mobile.calls

import android.os.Handler
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * An open line to Supabase Realtime, so that a live sale alert is on the phone within a second or two (owner 2027-01-02: Supabase
 * only, no Firebase). Nothing but an empty knock comes through it; the phone then asks JewelOS as it does every few seconds anyway
 * (Alerts.poll). So a line that breaks costs time, never an alert. Only phones of people who are told about a store keep one.
 *
 * Every call is made on the service's own thread.
 */
class LiveLine(private val handler: Handler, private val onKnock: () -> Unit) {
  private val client by lazy { OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).pingInterval(25, TimeUnit.SECONDS).build() }
  private var socket: WebSocket? = null
  private var address: String? = null // url and topic of the line that is open or being opened
  private var failures = 0
  private val beat = object : Runnable {
    override fun run() {
      val open = socket ?: return
      if (!open.send(message("phoenix", "heartbeat", JSONObject()))) { lost(open); return }
      handler.postDelayed(this, BEAT_MS)
    }
  }
  private var again: Runnable? = null

  /** Opens, keeps or closes the line, as the last answer of JewelOS says. */
  fun keep(url: String?, key: String?, topic: String?) {
    val wanted = if (url != null && key != null && topic != null && Regex("^phone:[0-9a-f]{64}$").matches(topic)) "$url|$topic" else null
    if (wanted == address) return
    close()
    if (wanted == null) return
    address = wanted
    open(url!!, key!!, topic!!)
  }

  private fun open(url: String, key: String, topic: String) {
    val request = Request.Builder().url(url.trimEnd('/').replaceFirst("https://", "wss://") + "/realtime/v1/websocket?apikey=$key&vsn=1.0.0").build()
    val mine = address
    socket = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        val config = JSONObject().put("broadcast", JSONObject().put("ack", false).put("self", false)).put("presence", JSONObject().put("enabled", false)).put("private", false)
        webSocket.send(message("realtime:$topic", "phx_join", JSONObject().put("config", config)))
        handler.post { if (socket === webSocket) { handler.removeCallbacks(beat); handler.postDelayed(beat, BEAT_MS) } }
      }
      override fun onMessage(webSocket: WebSocket, text: String) {
        val event = runCatching { JSONObject(text) }.getOrNull() ?: return
        if (event.optString("topic") != "realtime:$topic") return
        when (event.optString("event")) {
          "broadcast" -> handler.post(onKnock)
          // Joined. Something may have happened while the line was down.
          "phx_reply" -> if (event.optJSONObject("payload")?.optString("status") == "ok") handler.post { if (failures > 0) { failures = 0; onKnock() } } else handler.post { lost(webSocket) }
          "phx_error", "phx_close" -> handler.post { lost(webSocket) }
        }
      }
      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); handler.post { lost(webSocket) } }
      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { handler.post { lost(webSocket) } }
    })
    again = Runnable { if (address == mine) open(url, key, topic) }
  }

  private fun lost(which: WebSocket) {
    if (socket !== which) return
    socket = null
    which.cancel()
    handler.removeCallbacks(beat)
    failures = minOf(failures + 1, 6)
    again?.let { handler.postDelayed(it, 1000L shl failures) } // 2 seconds to about a minute; asking goes on meanwhile.
  }

  fun close() {
    handler.removeCallbacks(beat)
    again?.let { handler.removeCallbacks(it) }
    again = null; address = null; failures = 0
    socket?.cancel()
    socket = null
  }

  private fun message(topic: String, event: String, payload: JSONObject): String {
    val ref = (++sent).toString()
    return JSONObject().put("topic", topic).put("event", event).put("payload", payload).put("ref", ref).put("join_ref", "1").toString()
  }
  @Volatile private var sent = 0

  companion object { private const val BEAT_MS = 25_000L }
}
