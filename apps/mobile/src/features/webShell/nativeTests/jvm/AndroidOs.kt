@file:Suppress("UNUSED_PARAMETER", "unused")
package android.os
import java.util.concurrent.*
class Looper
class Handler(looper: Looper) { fun postDelayed(work: Runnable, ms: Long): Boolean { MAIN.schedule(work, ms, TimeUnit.MILLISECONDS); return true }
  companion object { val MAIN: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { Thread(it, "main").apply { isDaemon = true } } } }
class PowerManager { fun newWakeLock(a: Int, b: String) = WakeLock(); companion object { const val PARTIAL_WAKE_LOCK = 1 }
  class WakeLock { var isHeld = false; fun setReferenceCounted(b: Boolean) {}; fun acquire(ms: Long) { isHeld = true }; fun release() { isHeld = false } } }
object SystemClock { fun elapsedRealtime() = System.nanoTime() / 1_000_000 }
object Build { object VERSION { const val SDK_INT = 34 } }
