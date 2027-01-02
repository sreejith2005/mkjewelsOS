@file:Suppress("UNUSED_PARAMETER", "unused")
// The few Android classes RecorderService.kt uses, so that its real code runs on a computer (see RecorderRounds.kt).
package android.app
import android.content.*
open class Service : Context() {
  open fun onBind(intent: Intent?): Any? = null
  open fun onCreate() {}
  open fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = 0
  open fun onTimeout(startId: Int, fgsType: Int) {}
  open fun onDestroy() {}
  fun startForeground(id: Int, note: Notification, type: Int = 0) {}
  fun stopForeground(how: Int) {}
  fun stopSelf() {}
  companion object { const val START_NOT_STICKY = 2; const val STOP_FOREGROUND_REMOVE = 1 }
}
class Notification {
  class Action { class Builder(icon: Any?, title: String, intent: PendingIntent) { fun build() = Action() } }
  class BigTextStyle { fun bigText(text: String) = this }
  class Builder(context: Context, channel: String) {
    fun setSmallIcon(i: Int) = this; fun setContentTitle(t: String) = this; fun setContentText(t: String) = this; fun setStyle(s: BigTextStyle) = this
    fun setContentIntent(i: PendingIntent) = this; fun setOngoing(b: Boolean) = this; fun setOnlyAlertOnce(b: Boolean) = this; fun setShowWhen(b: Boolean) = this
    fun setUsesChronometer(b: Boolean) = this; fun setWhen(l: Long) = this; fun addAction(a: Action) = this; fun setProgress(a: Int, b: Int, c: Boolean) = this
    fun setAutoCancel(b: Boolean) = this; fun setTimeoutAfter(l: Long) = this; fun build() = Notification()
  }
}
class NotificationChannel(id: String, name: String, importance: Int)
class NotificationManager { fun cancel(id: Int) {}; fun notify(id: Int, n: Notification) {}; fun createNotificationChannel(c: NotificationChannel) {}
  companion object { const val IMPORTANCE_LOW = 2; const val IMPORTANCE_HIGH = 4 } }
class PendingIntent { companion object { const val FLAG_IMMUTABLE = 1; const val FLAG_UPDATE_CURRENT = 2
  fun getActivity(c: Context, code: Int, i: Intent, f: Int) = PendingIntent(); fun getService(c: Context, code: Int, i: Intent, f: Int) = PendingIntent() } }
