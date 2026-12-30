package com.jewelos.mobile.calls

import android.Manifest
import android.content.Context
import android.os.Build
import android.telecom.PhoneAccount
import android.telecom.TelecomManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

/**
 * Which SIM a call was on (app 7, migration 0665). When the company takes calls by official number, only calls on a SIM
 * with an official number leave the phone; a personal SIM's calls are not even kept here.
 *
 * Android writes the phone account of every call into its history (PHONE_ACCOUNT_ID): the SIM's serial number on older
 * versions, its subscription id on newer ones. Neither leaves the phone: JewelOS gets a key made from it with a random word
 * of this phone. Whether a SIM is an official one is the server's answer (CallSync), by the number the SIM tells or, for the
 * many SIMs that tell none, by what the person chose.
 */
object CallSims {
  class Sim(val key: String, val label: String, val number: String?, val ids: Set<String>)

  private const val PREFS = "jewelos_call_sims"
  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun keyOf(context: Context, id: String): String {
    val prefs = prefs(context)
    val salt = synchronized(this) { prefs.getString("salt", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("salt", it).commit() } }
    return MessageDigest.getInstance("SHA-256").digest("$salt:$id".toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) }.take(24)
  }

  /** The SIMs in this phone; null when Android does not allow asking. */
  fun list(context: Context): List<Sim>? {
    if (!CallDevice.granted(context, Manifest.permission.READ_PHONE_STATE)) return null
    return try {
      val telecom = context.getSystemService(TelecomManager::class.java) ?: return null
      val telephony = context.getSystemService(TelephonyManager::class.java)
      val subscriptions = context.getSystemService(SubscriptionManager::class.java)
      val infos = subscriptions?.activeSubscriptionInfoList ?: emptyList<SubscriptionInfo>()
      telecom.callCapablePhoneAccounts.mapNotNull { handle ->
        // Its name and number need "phone numbers"; without it the SIM is still told apart.
        val account = try { telecom.getPhoneAccount(handle) } catch (error: SecurityException) { null }
        val subId = if (Build.VERSION.SDK_INT >= 30) try { telephony?.getSubscriptionId(handle) } catch (error: Exception) { null } else null
        val info = infos.firstOrNull { it.subscriptionId == subId }
          ?: infos.firstOrNull { it.subscriptionId.toString() == handle.id || (serial(it).isNotEmpty() && serial(it) == handle.id) }
        // An internet calling account is no SIM.
        if (info == null && account?.hasCapabilities(PhoneAccount.CAPABILITY_SIM_SUBSCRIPTION) != true && handle.componentName.packageName != "com.android.phone") return@mapNotNull null
        val name = (info?.displayName ?: info?.carrierName ?: account?.label ?: "").toString().trim()
        val slot = info?.simSlotIndex?.takeIf { it >= 0 }?.let { "SIM ${it + 1}" }
        Sim(keyOf(context, handle.id), listOfNotNull(slot, name.takeIf { it.isNotEmpty() && it != slot }).joinToString(" · ").ifEmpty { "SIM" }.take(60),
          number(subscriptions, info, account), setOfNotNull(handle.id, info?.subscriptionId?.toString(), info?.let(::serial)?.takeIf { it.isNotEmpty() }))
      }.distinctBy { it.key }.sortedBy { it.label }.take(6)
    } catch (error: Exception) { null }
  }

  @Suppress("DEPRECATION") // Empty from Android 10 on, where the phone account carries another id.
  private fun serial(info: SubscriptionInfo): String = info.iccId ?: ""

  /** The SIM's own number, where the SIM or the network tells it. Many Indian SIMs do not. */
  private fun number(subscriptions: SubscriptionManager?, info: SubscriptionInfo?, account: PhoneAccount?): String? {
    val told = ArrayList<String?>()
    if (info != null && Build.VERSION.SDK_INT >= 33) told.add(try { subscriptions?.getPhoneNumber(info.subscriptionId) } catch (error: Exception) { null })
    @Suppress("DEPRECATION")
    if (info != null) told.add(try { info.number } catch (error: Exception) { null })
    for (address in listOf(account?.subscriptionAddress, account?.address)) if (address?.scheme == PhoneAccount.SCHEME_TEL) told.add(address.schemeSpecificPart)
    return told.firstOrNull { value -> value != null && value.count { it.isDigit() } in 10..15 }?.filter { it.isDigit() || it == '+' }
  }

  /** For the page and the server: {key, label, number?}. */
  fun json(sims: List<Sim>): JSONArray = JSONArray().also { out ->
    for (sim in sims) out.put(JSONObject().put("key", sim.key).put("label", sim.label).apply { sim.number?.let { put("number", it) } })
  }

  // What the server said last (CallSync) --------------------------------------------------------------------------------

  /** `rule` and `sims` of calls_phone_sync_v1's answer; without a rule every SIM's calls are taken, as before app 7. */
  fun remember(context: Context, answer: JSONObject) {
    val official = answer.optString("rule") == "official_number"
    prefs(context).edit().putBoolean("official", official).putString("office", if (official) (answer.optJSONObject("sims") ?: JSONObject()).toString() else null).commit()
  }
  fun forget(context: Context) { prefs(context).edit().remove("official").remove("office").remove("unmatched").commit() }
  fun byNumber(context: Context): Boolean = prefs(context).getBoolean("official", false)
  fun unmatched(context: Context): Int = prefs(context).getInt("unmatched", 0)

  /** One look at the SIMs and at what was said about them, for a round of calls. */
  class Check(private val official: Boolean, private val sims: List<Sim>, private val office: JSONObject) {
    /** Every SIM in the phone is an official one: a call whose SIM Android did not write is official too. */
    val allOffice: Boolean = sims.isNotEmpty() && sims.all { decided(it.key) == true }
    var unmatched = 0
      private set

    private val anyOffice: Boolean = sims.any { decided(it.key) == true }

    /** What was said about one SIM: true, false, or null while nobody has. */
    fun decided(key: String): Boolean? = if (office.isNull(key)) null else office.optBoolean(key)

    /** The key of the SIM a history row names, or of any SIM when all are official; null when it cannot be told. */
    fun simOf(account: String?): String? {
      val sim = account?.takeIf { it.isNotEmpty() }?.let { id -> sims.firstOrNull { id in it.ids } }
      if (sim != null) return sim.key
      if (allOffice) return sims.first().key
      return null
    }

    /**
     * Whether a history row is JewelOS's: true, false, or null while that cannot be said (no SIM can be read, or nobody has
     * said which one is official). Once one SIM is official, a SIM without an answer holds nothing up: it is left out, and
     * the hourly comparison brings its calls of three days if it turns out to be official too.
     */
    fun takes(account: String?): Boolean? {
      if (!official) return true
      if (sims.isEmpty()) return null
      val key = simOf(account)
      val said = key?.let(::decided)
      if (said != null) return said
      if (!anyOffice && sims.any { decided(it.key) == null }) return null
      if (key == null) unmatched++
      return false
    }
  }

  fun check(context: Context): Check {
    val office = prefs(context).getString("office", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
    return Check(byNumber(context), list(context) ?: emptyList(), office)
  }
  fun noteUnmatched(context: Context, count: Int) { if (count > 0) prefs(context).edit().putInt("unmatched", minOf(unmatched(context) + count, 999_999)).apply() }
}
