package com.jewelos.mobile.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import org.json.JSONObject

/**
 * Follows the phone's call state (declared in the manifest, so it runs even when the app is closed). It moves
 * JewelOS's own call record along (CallStore), names a ringing client and tells the page when a call ended. The calls
 * themselves come from Android's call history when the page asks (app 3), by which time Android has written them.
 */
class CallStateReceiver : BroadcastReceiver() {
  private companion object { /** SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX: the SIM this is about, where Android says it. */ const val SUBSCRIPTION = "android.telephony.extra.SUBSCRIPTION_INDEX" }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
    val now = System.currentTimeMillis()
    @Suppress("DEPRECATION") // The only way a receiver gets the incoming number; delivered only with READ_CALL_LOG.
    val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
    when (intent.getStringExtra(TelephonyManager.EXTRA_STATE)) {
      TelephonyManager.EXTRA_STATE_RINGING -> {
        CallOverlay.hide()
        if (CallStore.onRinging(context, number, now) && !number.isNullOrEmpty()) {
          CallsModule.emit(JSONObject().put("kind", "calls.ringing").put("number", number))
        }
      }
      TelephonyManager.EXTRA_STATE_OFFHOOK -> { CallOverlay.hide(); CallStore.onOffhook(context, now) }
      TelephonyManager.EXTRA_STATE_IDLE -> {
        // Any call that ended: the page reads the phone's history again (app 3: every call is logged).
        val subscription = intent.getIntExtra(SUBSCRIPTION, -1).takeIf { it >= 0 }
        val ended = CallStore.onIdle(context, now, subscription)
        // First of all "Add interaction", so it is there the moment the call ends.
        if (ended.popup) CallPopup.show(context, CallOverlay.Ended(now, ended.number, ended.seconds, ended.placed, ended.dialledAt))
        CallsModule.emit(JSONObject().put("kind", "calls.changed"))
        // A call dialled from the phone's own dialler: its number is in Android's history a fraction of a second after
        // it ends. Looked for eight times a second; the page is told the moment it is there, and a client's number
        // brings JewelOS forward for its sheet. Other calls were handed over above; the page is told once more later.
        val result = goAsync()
        Thread {
          try {
            val dialledAt = ended.dialledAt
            var call: CallDevice.HistoryRow? = null
            var tries = 0
            while (dialledAt != null && call == null && tries < 32) {
              Thread.sleep(125)
              call = CallStore.dialledCall(context, dialledAt)
              tries++
            }
            if (call != null && ended.popup) CallOverlay.complete(context, now, call.number, call.durationSeconds)
            else if (call != null && CallStore.asksForForm(context, call.number)) CallPopup.show(context, CallOverlay.Ended(now, call.number, call.durationSeconds, false))
            CallsModule.emit(JSONObject().put("kind", "calls.changed"))
            Thread.sleep(2_000)
            CallsModule.emit(JSONObject().put("kind", "calls.changed"))
          } catch (error: InterruptedException) {
            // The process is going away; the service or the alarm hands the calls over.
          } finally {
            // Without a page (app 6): the call goes up now, from the service or, when Android has stopped it, from here.
            val running = AlertsService.poke()
            if (!running) AlertsService.start(context)
            result.finish()
            if (!running) CallSync.run(context)
          }
        }.start()
      }
    }
  }
}
