package com.kharcha.app

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.provider.Settings
import android.provider.Telephony
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/** Methods exposed to the web UI as window.KharchaNative. Data never leaves the device. */
class NativeBridge(private val activity: MainActivity) {
    private val ctx: Context get() = activity.applicationContext

    @JavascriptInterface
    fun hasSmsPermission(): Boolean =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

    @JavascriptInterface
    fun requestSmsPermission() = activity.runOnUiThread { activity.requestSms() }

    /** Inbox SMS from senders with letters in their name (banks, merchants); personal numbers are skipped. */
    @JavascriptInterface
    fun getSms(since: Double): String {
        if (!hasSmsPermission()) return "[]"
        val out = JSONArray()
        ctx.contentResolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
            "${Telephony.Sms.DATE} > ?",
            arrayOf(since.toLong().toString()),
            "${Telephony.Sms.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                val address = c.getString(1) ?: continue
                if (address.none { it.isLetter() }) continue
                out.put(
                    JSONObject()
                        .put("id", c.getLong(0))
                        .put("address", address)
                        .put("body", c.getString(2) ?: "")
                        .put("date", c.getLong(3)),
                )
            }
        }
        return out.toString()
    }

    @JavascriptInterface
    fun requestContactsPermission() = activity.runOnUiThread { activity.requestContacts() }

    /** Contact names + last 10 digits of phone numbers, only if the user granted access. */
    @JavascriptInterface
    fun getContacts(): String {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return "null"
        val byName = LinkedHashMap<String, MutableSet<String>>()
        ctx.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
            null, null, null,
        )?.use { c ->
            while (c.moveToNext()) {
                val name = c.getString(0)?.trim().orEmpty()
                if (name.isEmpty()) continue
                val digits = c.getString(1).orEmpty().filter { it.isDigit() }.takeLast(10)
                val set = byName.getOrPut(name) { mutableSetOf() }
                if (digits.length == 10) set += digits
            }
        }
        val out = JSONArray()
        byName.forEach { (name, phones) -> out.put(JSONObject().put("name", name).put("phones", JSONArray(phones.toList()))) }
        return out.toString()
    }

    @JavascriptInterface
    fun hasNotificationAccess(): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

    @JavascriptInterface
    fun openNotificationAccess() = activity.runOnUiThread {
        val intent = if (Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
                Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                ComponentName(ctx, UpiNotificationListener::class.java).flattenToString(),
            )
        } else {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        }
        runCatching { activity.startActivity(intent) }
            .onFailure { activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
    }

    @JavascriptInterface
    fun getNotifications(since: Double): String = NotificationLog.read(ctx, since.toLong())

    /** {time, amount} of the payment whose notification was tapped, once; else "" */
    @JavascriptInterface
    fun takeOpenRequest(): String = activity.openRequest.also { activity.openRequest = null } ?: ""

    @JavascriptInterface
    fun spendAlertsEnabled(): Boolean = SpendAlerts.isEnabled(ctx)

    @JavascriptInterface
    fun setSpendAlerts(on: Boolean) {
        if (on) activity.runOnUiThread { activity.requestSpendAlerts() } else SpendAlerts.setEnabled(ctx, false)
    }

    /** Categories tapped on spend notifications, waiting to be applied: [{id, time, amount, category}] */
    @JavascriptInterface
    fun getQuickLabels(): String = SpendAlerts.pending(ctx)

    @JavascriptInterface
    fun ackQuickLabels(idsJson: String) = SpendAlerts.ack(ctx, idsJson)

    /** {top: [categories], known: {quickKey(payee): category}} used to pick the notification buttons */
    @JavascriptInterface
    fun setQuickProfile(json: String) = SpendAlerts.setProfile(ctx, json)

    /** Labels saved by v0.1 (native UI), so they carry over to the new UI. */
    @JavascriptInterface
    fun getLegacyLabels(): String {
        val prefs = ctx.getSharedPreferences("labels", Context.MODE_PRIVATE)
        return JSONObject()
            .put("payees", JSONObject(prefs.getString("payees", "{}")!!))
            .put("overrides", JSONObject(prefs.getString("overrides", "{}")!!))
            .toString()
    }

    @JavascriptInterface
    fun openAppSettings() = activity.runOnUiThread {
        activity.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)),
        )
    }

    @JavascriptInterface
    fun shareText(fileName: String, text: String) = activity.runOnUiThread {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, fileName)
            .putExtra(Intent.EXTRA_TEXT, text)
        activity.startActivity(Intent.createChooser(send, "Save labels backup"))
    }
}
