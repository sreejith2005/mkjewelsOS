@file:Suppress("UNUSED_PARAMETER", "unused")
package android.content
import java.util.concurrent.ConcurrentHashMap
class SharedPreferences { private val held = ConcurrentHashMap<String, String>()
  fun getString(k: String, d: String): String? = held[k] ?: d; fun edit() = Editor()
  inner class Editor { fun putString(k: String, v: String): Editor { held[k] = v; return this }; fun apply() {} } }
open class Context {
  val mainLooper = android.os.Looper(); val mainExecutor = java.util.concurrent.Executor { it.run() }; val packageName = "test"
  fun getSystemService(name: String): Any = when (name) { "audio" -> android.media.AudioManager(); "power" -> android.os.PowerManager(); else -> android.app.NotificationManager() }
  fun getSharedPreferences(name: String, mode: Int) = kept
  companion object { val kept = SharedPreferences(); const val MODE_PRIVATE = 0; const val AUDIO_SERVICE = "audio"; const val POWER_SERVICE = "power"; const val NOTIFICATION_SERVICE = "notification" }
}
class Intent(val a: Any? = null, b: Any? = null) { var action: String? = null; private val extras = HashMap<String, String>()
  fun setAction(v: String): Intent { action = v; return this }; fun setPackage(v: String) = this; fun addFlags(f: Int) = this
  fun putExtra(k: String, v: String): Intent { extras[k] = v; return this }; fun getStringExtra(k: String): String? = extras[k]
  companion object { const val ACTION_VIEW = "view"; const val FLAG_ACTIVITY_NEW_TASK = 1 } }
