package com.kharcha.app

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Captures payment notifications from UPI and banking apps. They often show the real payee name
 * (e.g. "Paid ₹45 to Apollo Pharmacy") when the bank SMS hides it. Stored in app-private storage only.
 */
class UpiNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() {
        runCatching { activeNotifications?.forEach { record(it) } }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) = record(sbn)

    private fun record(sbn: StatusBarNotification) {
        if (sbn.packageName == GMAIL) return recordEmail(sbn)
        if (sbn.packageName !in PACKAGES) return
        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()
        if (title.isNullOrBlank() && text.isNullOrBlank()) return
        if (!MONEY.containsMatchIn("$title $text")) return
        NotificationLog.append(this, sbn.postTime, sbn.packageName, title, text)
    }

    /**
     * Gmail: keep only Amazon emails that mention an amount (Amazon Pay payment emails). Every other email
     * is ignored and never stored. Several new emails can arrive as one notification with one line each.
     */
    private fun recordEmail(sbn: StatusBarNotification) {
        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() }.orEmpty()
        val items = if (lines.isNotEmpty()) lines.map { "" to it } else listOf(title to body)
        for ((from, text) in items) {
            val all = "$from $text"
            if (!AMAZON.containsMatchIn(all) || !MONEY.containsMatchIn(all)) continue
            NotificationLog.append(this, sbn.postTime, GMAIL, from, text)
        }
    }

    private companion object {
        const val GMAIL = "com.google.android.gm"
        val AMAZON = Regex("amazon|apay", RegexOption.IGNORE_CASE)
        val MONEY = Regex("""₹|Rs\.?\s?\d|INR""", RegexOption.IGNORE_CASE)
        val PACKAGES = setOf(
            "com.google.android.apps.nbu.paisa.user", // Google Pay
            "com.phonepe.app",
            "net.one97.paytm",
            "in.org.npci.upiapp", // BHIM
            "com.dreamplug.androidapp", // CRED
            "in.amazon.mShop.android.shopping",
            "com.mobikwik_new",
            "com.naviapp",
            "money.jupiter",
            "com.epifi.paisa", // Fi
            "com.snapwork.hdfc", // HDFC MobileBanking
            "com.hdfcbank.payzapp", "com.enstage.wibmo.hdfc", // PayZapp
            "com.csam.icici.bank.imobile",
            "com.sbi.lotusintouch", "com.sbi.upi", // YONO, BHIM SBI Pay
            "com.axis.mobile",
            "com.msf.kbank.mobile", // Kotak
            "com.idfcfirstbank.optimus",
            "com.infrasofttech.indianBank",
            "com.bankofbaroda.mconnect",
        )
    }
}

object NotificationLog {
    private const val FILE = "upi_notifications.jsonl"
    private const val MAX_LINES = 4000

    @Synchronized
    fun append(ctx: Context, time: Long, pkg: String, title: String?, text: String?) {
        val f = File(ctx.filesDir, FILE)
        val line = JSONObject().put("time", time).put("pkg", pkg).put("title", title ?: "").put("text", text ?: "").toString()
        if (f.exists() && f.useLines { lines -> lines.any { it == line } }) return
        f.appendText(line + "\n")
        val lines = f.readLines()
        if (lines.size > MAX_LINES) f.writeText(lines.takeLast(MAX_LINES).joinToString("\n", postfix = "\n"))
    }

    @Synchronized
    fun read(ctx: Context, since: Long): String {
        val f = File(ctx.filesDir, FILE)
        val out = JSONArray()
        if (!f.exists()) return out.toString()
        f.forEachLine { line ->
            runCatching { JSONObject(line) }.getOrNull()?.takeIf { it.optLong("time") > since }?.let { out.put(it) }
        }
        return out.toString()
    }
}
