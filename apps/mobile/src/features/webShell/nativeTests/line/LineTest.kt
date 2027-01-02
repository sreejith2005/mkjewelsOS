package com.jewelos.mobile.calls

import android.os.Handler
import okhttp3.OkHttpClient
import okhttp3.Response
import org.json.JSONObject

/** The real LiveLine.kt with a pretended socket. See run.sh. */
fun main() {
  val handler = Handler(); var knocks = 0; val line = LiveLine(handler) { knocks++ }
  val topic = "phone:" + "a".repeat(64); val opened = OkHttpClient.opened
  fun keep() = line.keep("https://x.supabase.co/", "key", topic)
  fun said(i: Int) = opened[i].sent.map { JSONObject(it) }
  fun tell(i: Int, event: String, payload: JSONObject = JSONObject(), to: String = "realtime:$topic") { opened[i].listener.onMessage(opened[i], JSONObject().put("topic", to).put("event", event).put("payload", payload).toString()); handler.run(0) }
  fun ok(what: String, yes: Boolean) { check(yes) { what }; println("ok  $what") }

  line.keep("https://x.supabase.co", "key", null); line.keep("https://x.supabase.co", "key", "phone:short"); ok("nobody who is not told keeps a line", opened.isEmpty())
  keep(); keep(); ok("one line, to Supabase Realtime", opened.size == 1 && opened[0].url == "wss://x.supabase.co/realtime/v1/websocket?apikey=key&vsn=1.0.0")
  opened[0].listener.onOpen(opened[0], Response()); handler.run(0)
  ok("joins its own channel", said(0).single().let { it.getString("event") == "phx_join" && it.getString("topic") == "realtime:$topic" && !it.getJSONObject("payload").getJSONObject("config").getBoolean("private") })
  tell(0, "phx_reply", JSONObject().put("status", "ok")); ok("joining is no alert", knocks == 0)
  tell(0, "broadcast"); tell(0, "broadcast", to = "realtime:else"); ok("a knock on this channel asks at once", knocks == 1)
  handler.run(60_000); ok("stays alive", said(0).count { it.getString("event") == "heartbeat" && it.getString("topic") == "phoenix" } == 2)
  opened[0].listener.onFailure(opened[0], Exception(), null); opened[0].listener.onFailure(opened[0], Exception(), null); handler.run(1_500); ok("waits a moment after a break", opened.size == 1)
  handler.run(1_000); ok("then opens again, once", opened.size == 2)
  opened[1].listener.onOpen(opened[1], Response()); tell(1, "phx_reply", JSONObject().put("status", "ok")); ok("and asks for what it missed", knocks == 2)
  tell(1, "phx_error"); handler.run(3_000); ok("also when the channel is refused or closed", opened.size == 3)
  for (i in 2..8) { opened[i].listener.onFailure(opened[i], Exception(), null); handler.run(65_000) }
  ok("less and less often without a network", opened.size == 10)
  line.keep(null, null, null); handler.run(200_000); ok("closes when the person is not told any more, and stays closed", opened.size == 10 && opened[9].dead)
}
