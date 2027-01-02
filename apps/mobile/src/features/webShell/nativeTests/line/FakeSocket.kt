@file:Suppress("UNUSED_PARAMETER")
package okhttp3
class Response
class Request(val url: String) { class Builder { private var u = ""; fun url(s: String): Builder { u = s; return this }; fun build() = Request(u) } }
class WebSocket(val url: String, val listener: WebSocketListener) { val sent = ArrayList<String>(); var dead = false
  fun send(text: String): Boolean { if (dead) return false; sent.add(text); return true }; fun close(code: Int, reason: String?) = true; fun cancel() { dead = true } }
abstract class WebSocketListener { open fun onOpen(webSocket: WebSocket, response: Response) {}; open fun onMessage(webSocket: WebSocket, text: String) {}
  open fun onClosing(webSocket: WebSocket, code: Int, reason: String) {}; open fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {} }
class OkHttpClient { class Builder { fun connectTimeout(a: Long, u: java.util.concurrent.TimeUnit) = this; fun readTimeout(a: Long, u: java.util.concurrent.TimeUnit) = this; fun pingInterval(a: Long, u: java.util.concurrent.TimeUnit) = this; fun build() = OkHttpClient() }
  fun newWebSocket(r: Request, l: WebSocketListener) = WebSocket(r.url, l).also { opened.add(it) }; companion object { val opened = ArrayList<WebSocket>() } }
