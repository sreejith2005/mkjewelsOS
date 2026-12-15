package com.jewelos.mobile.recorder

import android.view.WindowManager
import com.facebook.react.bridge.*

/**
 * CRM data protection (2026-12-15): while a customer page is open, Android's FLAG_SECURE keeps the
 * screen out of screenshots, screen recordings and the recent-apps preview. It cannot stop a photo
 * of the screen taken with another device. The JavaScript side decides when (screenProtection.ts).
 */
class ScreenProtectionModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "JewelOSScreenProtection"
  @ReactMethod fun setProtected(on: Boolean) {
    val activity = context.currentActivity ?: return
    activity.runOnUiThread {
      if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
