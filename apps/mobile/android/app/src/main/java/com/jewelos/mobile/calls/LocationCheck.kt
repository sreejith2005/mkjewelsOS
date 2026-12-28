package com.jewelos.mobile.calls

import android.Manifest
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.Build
import org.json.JSONObject

/**
 * Attendance (app 5, migration 0620): whether the position the page has just read was made up by a fake location app.
 * Android marks every such position. The page asks right after its own reading, so the newest known positions are the
 * ones it used; nothing is read from the satellites here, and no position leaves this check. Without the permission, or
 * without a position from the last ten minutes, there is no answer and the page says so to the server.
 */
object LocationCheck {
  private const val RECENT_MS = 10 * 60 * 1000L

  fun run(context: Context): JSONObject {
    val allowed = CallDevice.granted(context, Manifest.permission.ACCESS_FINE_LOCATION) || CallDevice.granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (!allowed || manager == null) return JSONObject()
    val now = System.currentTimeMillis()
    val recent = manager.getProviders(true).mapNotNull { provider ->
      try { manager.getLastKnownLocation(provider) } catch (_: SecurityException) { null } catch (_: IllegalArgumentException) { null }
    }.filter { kotlin.math.abs(now - it.time) < RECENT_MS }
    if (recent.isEmpty()) return JSONObject()
    return JSONObject().put("mock", recent.any { isMade(it) })
  }

  @Suppress("DEPRECATION")
  private fun isMade(location: Location): Boolean = if (Build.VERSION.SDK_INT >= 31) location.isMock else location.isFromMockProvider
}
