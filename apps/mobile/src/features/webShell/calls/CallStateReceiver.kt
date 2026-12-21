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
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
    val now = System.currentTimeMillis()
    @Suppress("DEPRECATION") // The only way a receiver gets the incoming number; delivered only with READ_CALL_LOG.
    val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
    when (intent.getStringExtra(TelephonyManager.EXTRA_STATE)) {
      TelephonyManager.EXTRA_STATE_RINGING ->
        if (CallStore.onRinging(context, number, now) && !number.isNullOrEmpty()) {
          CallsModule.emit(JSONObject().put("kind", "calls.ringing").put("number", number))
        }
      TelephonyManager.EXTRA_STATE_OFFHOOK -> CallStore.onOffhook(context, now)
      TelephonyManager.EXTRA_STATE_IDLE -> {
        // Any call that ended: the page reads the phone's history again (app 3: every call is logged).
        val ended = CallStore.onIdle(context, now)
        CallsModule.emit(JSONObject().put("kind", "calls.changed"))
        if (ended.popup) CallPopup.show(context)
      }
    }
  }
}
