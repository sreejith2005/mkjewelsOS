package com.jewelos.mobile.recorder

import android.content.Intent
import android.media.AudioManager
import android.media.AudioRecord
import android.os.Handler
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.URL
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.HttpsURLConnection
import kotlin.random.Random
import org.json.JSONObject

/** Pause and Continue, again and again, on the real RecorderService with a bad connection. See run.sh. */
private val ids = mapOf("id" to "s1", "tenant_id" to "t", "branch_id" to "b", "employee_id" to "e", "device_id" to "d")
private val random = Random(7)
@Volatile private var connectMs = 0L
@Volatile private var failing = 0 // of 100 calls
private val heard = ByteArrayOutputStream()
private val next = AtomicInteger()
private val used = HashSet<String>()

private class Call(url: URL) : HttpsURLConnection(url) {
  private val out = ByteArrayOutputStream(); private var answer: JSONObject? = null; private var code = 0
  override fun getOutputStream() = out
  override fun connect() {}
  override fun disconnect() {}
  override fun usingProxy() = false
  override fun getCipherSuite() = ""
  override fun getLocalCertificates(): Array<java.security.cert.Certificate>? = null
  override fun getServerCertificates(): Array<java.security.cert.Certificate> = emptyArray()
  override fun getResponseCode(): Int {
    if (code != 0) return code
    val body = JSONObject(out.toString("UTF-8")); val path = url.path
    Thread.sleep(if (path == "/v1/connect") connectMs else 1)
    if (path == "/v1/connect" && !used.add(body.getString("ticket"))) { code = 403; return code }
    if (random.nextInt(100) < failing) throw java.io.IOException("no connection")
    code = 200
    answer = when (path) {
      "/v1/connect" -> JSONObject().put("session", JSONObject(ids)).put("ingest_token", "token").put("expires_at", "2099-01-01T00:00:00Z")
      "/v1/chunks" -> {
        val n = body.getInt("sequence")
        if (n == next.get()) { heard.write(java.util.Base64.getDecoder().decode(body.getString("data"))); next.incrementAndGet() } else check(n < next.get()) { "gap at $n" }
        JSONObject().put("sequence", n).put("sha256", body.getString("sha256")).put("next_sequence", n + 1)
      }
      else -> { check(body.getInt("last_sequence") == next.get() - 1) { "sealed too early" }; JSONObject() }
    }
    return code
  }
  override fun getInputStream() = ByteArrayInputStream(answer.toString().toByteArray())
}

fun main(args: Array<String>) {
  val together = "two-commands" !in args // An older page sends the ticket and Continue one after the other.
  val rounds = 200
  URL.setURLStreamHandlerFactory { if (it != "https") null else object : java.net.URLStreamHandler() { override fun openConnection(u: URL) = Call(u) } }
  val service = RecorderService()
  fun <T> main(work: () -> T): T = Handler.MAIN.submit(work).get(20, TimeUnit.SECONDS)
  val tickets = AtomicInteger()
  fun ticket(kind: String) = JSONObject().put("kind", kind).put("requestId", "r").put("sessionId", "s1").put("session", JSONObject(ids)).put("ticket", "ticket-${tickets.incrementAndGet()}")
    .put("expires_at", "2099-01-01T00:00:00Z").put("upload_url", "https://rec.test").put("stream_url", "wss://rec.test")
  fun send(command: JSONObject) { main { service.onStartCommand(Intent().putExtra("command", command.toString()), 0, 1) } }
  fun plain(kind: String) = JSONObject().put("kind", kind).put("requestId", "r").put("sessionId", "s1")
  fun status() = RecorderService.snapshot(service)
  fun wait(ms: Long, what: () -> Boolean): Boolean { val end = System.nanoTime() + ms * 1_000_000; while (System.nanoTime() < end) { if (what()) return true; Thread.sleep(2) }; return what() }
  // What the page does when the phone asks for a ticket (RecordingBanner.tsx).
  val open = java.util.concurrent.atomic.AtomicBoolean(true)
  val page = Thread { while (open.get()) { Thread.sleep(400); if (status().optString("network") == "ticket_required") send(ticket("recorder.start")) } }.apply { isDaemon = true }
  main { service.onCreate() }
  connectMs = 250; AudioRecord.closing = 30
  send(ticket("recorder.start")); page.start()
  val wrong = sortedMapOf<String, Int>()
  for (round in 1..rounds) {
    failing = if (round % 4 == 0) 60 else 10
    Thread.sleep(random.nextLong(5, 60))
    send(plain("recorder.pause"))
    if (round % 3 != 0) Thread.sleep(random.nextLong(0, 50)) // Every third time at once, while the microphone is still closing.
    if (together) send(ticket("recorder.resume")) else { send(ticket("recorder.start")); send(plain("recorder.resume")) }
    if (!wait(2000) { status().optString("state") == "recording" }) {
      val why = status().optString("error").ifEmpty { "did not continue" }; wrong[why] = (wrong[why] ?: 0) + 1
      wait(3000) { send(plain("recorder.resume")); Thread.sleep(100); status().optString("state") == "recording" }
    }
  }
  // A refusal says why, and the next try works.
  if ("before" !in args) {
    send(plain("recorder.pause")); wait(1000) { AudioRecord.open.get() == 0 }; Thread.sleep(50)
    AudioManager.busy = true; send(ticket("recorder.resume")); check(status().optString("error") == "audio_busy") { status() }
    AudioManager.busy = false; send(ticket("recorder.resume")); check(wait(2000) { status().optString("state") == "recording" })
    // Pause right after Continue wins: the microphone must not come on by itself afterwards.
    send(plain("recorder.pause")); send(ticket("recorder.resume")); send(plain("recorder.pause")); Thread.sleep(400)
    check(status().optString("state") == "paused" && AudioRecord.open.get() == 0) { "the microphone came on after Pause" }
  }
  failing = 0
  send(plain("recorder.stop"))
  if ("before" !in args) { val late = ticket("recorder.start").put("expires_at", "2001-01-01T00:00:00Z"); send(late); check(status().optString("state") in listOf("saving", "processing")) { "a late ticket broke the saving" } }
  val finished = wait(60_000) { status().optString("state") == "processing" }
  open.set(false)
  val all = heard.toByteArray(); var lost = AudioRecord.given.get() - all.size / 2
  for (i in 0 until all.size / 2) if (((all[2 * i].toInt() and 255) or (all[2 * i + 1].toInt() shl 8)).toShort() != i.toShort()) { lost = maxOf(lost, 1); break }
  println("$rounds rounds, ${wrong.values.sum()} false errors $wrong, ${all.size / 2} samples saved, $lost lost, finished: $finished")
  Runtime.getRuntime().halt(if (wrong.isEmpty() && lost == 0L && finished) 0 else 1)
}
