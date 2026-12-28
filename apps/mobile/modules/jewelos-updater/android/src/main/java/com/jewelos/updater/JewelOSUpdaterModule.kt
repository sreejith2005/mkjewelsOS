package com.jewelos.updater

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private val updatePath = Regex("/cached_expo_files/JewelOS-[0-9]+\\.apk")

class JewelOSUpdaterModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("JewelOSUpdater")

    // False in the Google Play build, whose manifest leaves the permission out: there Play does the updating.
    Function("updatesItself") {
      val context = requireNotNull(appContext.reactContext)
      context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
        .requestedPermissions?.contains(Manifest.permission.REQUEST_INSTALL_PACKAGES) == true
    }

    AsyncFunction("openInstaller") { contentUri: String ->
      val activity = appContext.throwingActivity
      val uri = Uri.parse(contentUri)
      require(
        uri.scheme == "content" &&
          uri.authority == "${activity.packageName}.FileSystemFileProvider" &&
          uri.path?.matches(updatePath) == true
      ) { "Expected a JewelOS update APK in the app cache" }

      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

      // Updating can replace this process. The installer owns confirmation,
      // so there is no activity result for JewelOS to wait for.
      activity.startActivity(intent)
    }.runOnQueue(Queues.MAIN)
  }
}
