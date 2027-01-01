package com.kharcha.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale

/**
 * "You just spent ₹450 at Apollo Pharmacy — what was it?" with three category buttons.
 * A tap is queued here and applied by the web UI (matchQuickLabels) the next time it loads.
 * The full parser lives in web/core.js; this is only a light first pass to decide whether to ask.
 */
object SpendAlerts {
    const val TYPED_KEY = "typed_category"
    private const val PREFS = "spend_alerts"
    private const val CHANNEL = "spends"
    private const val UPI_WINDOW = 15 * 60 * 1000L
    private const val DUP_WINDOW = 3 * 60 * 1000L

    data class Spend(val amount: Double, val payee: String?)

    private val BANK_CODES = listOf(
        "HDFC", "SBI", "ICICI", "AXIS", "KOTAK", "KMB", "YESB", "IDFC", "INDUS", "IIB", "PNB", "BOB", "BARODA",
        "CANBNK", "CANARA", "UNION", "UBI", "AUBANK", "FEDBNK", "FEDERAL", "FEDSCP", "RBL", "PAYTM", "AMEX", "SCB", "BOI",
        "IOB", "CENTBK", "INDBNK", "DBS", "HSBC", "CITI", "JUPITER", "FIMONY", "SLICE", "ONECRD", "BOBCRD",
        "SBICRD", "SBMBNK", "EQUITAS", "UJJIVN", "IDBI", "BANDHN", "KVB", "CUB", "SIB", "DCB", "NSDL", "AIRBNK",
        "IPPB", "QCAMZN", "AMZPAY", "APAYBL",
    )
    private val ICONS = mapOf(
        "Groceries" to "🛒", "Food & drinks" to "☕", "Food delivery" to "🛵", "Shopping" to "🛍️", "Travel" to "🚕",
        "Fuel" to "⛽", "Bills & utilities" to "💡", "Rent" to "🏠", "Health" to "💊", "Entertainment" to "🎬",
        "Education" to "📚", "Personal care" to "💇", "Gifts & family" to "🎁", "Transfers to people" to "👤",
        "Investments" to "📈", "EMI & loans" to "🏦", "Insurance" to "🛡️", "Cash withdrawal" to "💵", "Other" to "📦",
    )
    private val DEFAULT_TOP = listOf("Food & drinks", "Groceries", "Shopping")

    private val I = RegexOption.IGNORE_CASE
    private val AMOUNT = Regex("""(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)""", I)
    private val DEBIT = Regex("""\b(debited|spent|sent|paid|txn|withdrawn|purchase|payment of|transferred|debit (?:INR|Rs))\b""", I)
    private val SKIP = Regex(
        """\bOTP\b|one[- ]time password|will be (debited|deducted)|is due|due date|minimum (amount )?due|bill of|""" +
            """has requested|request(ed)? (for|of) |e-?mandate|failed|declined|unsuccessful|reversed|refund|statement (for|of|is)|received towards|credited to your card""",
        I,
    )
    private val PAYEE = listOf(
        Regex("""(?:UPI|IMPS)/P2[AM]/\d+/([^¦|/]{2,40}?)\s*(?:¦|\||/|$)""", I),
        Regex("""debited towards\s+([A-Za-z][\w &.\-]{1,30}?)\s+for\b""", I),
        Regex("""\b(?:at|to)\s+(?:VPA\s+)?(\*?[\w.\-]+@[\w.]+)""", I),
        Regex(""";\s*([A-Za-z][A-Za-z0-9 &.'\-]{2,40}?)\s+credited""", I),
        Regex("""\b(?:to|at)\s+([A-Za-z][A-Za-z0-9 &.'\-]{2,40}?)(?=\s*(?:¦|\bon\b|\bref\b|\bby\b|\bvia\b|\bavl\b|\bUPI\b|\.\s|\.?$|,))""", I),
        Regex("""\bInfo:?\s*(?:UPI[/-])?([A-Za-z][^.¦]{2,40})""", I),
    )
    private val NOT_A_PAYEE = Regex("""^(your|a/?c|ac|acct|account|card|hdfc bank|bank)\b""", I)
    private val UPI_APPS = setOf("com.google.android.apps.nbu.paisa.user", "com.phonepe.app", "net.one97.paytm", "in.org.npci.upiapp")
    private val UPI_NAME = Regex("""(?:paid|sent|payment(?: of)?)(?:\s+(?:₹|Rs\.?)\s*[\d,.]+)?\s+(?:to|at)\s+([^₹\n]{2,40}?)(?:\s+(?:successfully|using|via|on)\b|[.!]|$)""", I)

    fun quickKey(payee: String?) = payee.orEmpty().lowercase().filter { it in 'a'..'z' || it in '0'..'9' }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isEnabled(ctx: Context) = prefs(ctx).getBoolean("enabled", false) &&
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

    fun setEnabled(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("enabled", on).apply()

    fun parse(sender: String, body: String): Spend? {
        val code = sender.uppercase().split('-').let { if (it.size >= 2) it[1] else it[0] }
        if (BANK_CODES.none { code.contains(it) }) return null
        val text = body.replace(Regex("""\s*\r?\n\s*"""), " ¦ ")
        if (SKIP.containsMatchIn(text) || !DEBIT.containsMatchIn(text)) return null
        val amount = AMOUNT.find(text)?.groupValues?.get(1)?.replace(",", "")?.toDoubleOrNull() ?: return null
        if (amount <= 0) return null
        val payee = PAYEE.firstNotNullOfOrNull { re ->
            re.find(text)?.groupValues?.get(1)?.trim()?.takeUnless { NOT_A_PAYEE.containsMatchIn(it) }
        }
        return Spend(amount, payee)
    }

    /** Banks often hide the payee (*cnoz@paytm). A GPay/PhonePe notification for the same amount usually has the name. */
    private fun nameFromUpiApp(ctx: Context, amount: Double, now: Long): String? {
        val recent = runCatching { JSONArray(NotificationLog.read(ctx, now - UPI_WINDOW)) }.getOrNull() ?: return null
        for (i in recent.length() - 1 downTo 0) {
            val n = recent.getJSONObject(i)
            if (n.optString("pkg") !in UPI_APPS) continue
            val all = n.optString("title") + "\n" + n.optString("text")
            val amounts = AMOUNT.findAll(all).mapNotNull { it.groupValues[1].replace(",", "").toDoubleOrNull() }
            if (amounts.none { kotlin.math.abs(it - amount) < 0.01 }) continue
            UPI_NAME.find(all)?.groupValues?.get(1)?.trim()?.let { return it }
        }
        return null
    }

    private fun profile(ctx: Context) =
        runCatching { JSONObject(prefs(ctx).getString("profile", "{}")!!) }.getOrDefault(JSONObject())

    fun setProfile(ctx: Context, json: String) {
        if (runCatching { JSONObject(json) }.isSuccess) prefs(ctx).edit().putString("profile", json).apply()
    }

    @Synchronized
    fun onSms(ctx: Context, sender: String, body: String) {
        if (!isEnabled(ctx)) return
        val spend = parse(sender, body) ?: return
        val now = System.currentTimeMillis()
        // Some banks send two SMS for one payment (e.g. UPI + card); ask once
        val p = prefs(ctx)
        if (p.getFloat("lastAmount", -1f).toDouble().let { kotlin.math.abs(it - spend.amount) < 0.01 } &&
            now - p.getLong("lastTime", 0) < DUP_WINDOW
        ) return
        p.edit().putFloat("lastAmount", spend.amount.toFloat()).putLong("lastTime", now).apply()

        val hidden = spend.payee == null || spend.payee.startsWith("*") || spend.payee.any { it.isDigit() }
        val name = (if (hidden) nameFromUpiApp(ctx, spend.amount, now) else null) ?: spend.payee
        val prof = profile(ctx)
        val known = listOfNotNull(name, spend.payee).firstNotNullOfOrNull { prof.optJSONObject("known")?.optString(quickKey(it))?.takeIf { c -> c.isNotEmpty() } }
        val top = prof.optJSONArray("top")?.let { a -> List(a.length()) { a.getString(it) } }?.ifEmpty { null } ?: DEFAULT_TOP
        val choices = (listOfNotNull(known) + top).distinct().take(2)
        show(ctx, now, spend.amount, name, known, choices)
    }

    private fun show(ctx: Context, time: Long, amount: Double, name: String?, known: String?, choices: List<String>) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Categorise new payments", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Asks what a payment was for, right after the bank SMS arrives"
            },
        )
        val id = (time / 1000 % Int.MAX_VALUE).toInt()
        val rupees = NumberFormat.getCurrencyInstance(Locale("en", "IN")).apply {
            maximumFractionDigits = if (amount % 1.0 == 0.0) 0 else 2
        }.format(amount)
        val open = PendingIntent.getActivity(
            ctx, id,
            Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(MainActivity.OPEN_TIME, time).putExtra(MainActivity.OPEN_AMOUNT, amount),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val b = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(if (name != null) "$rupees · $name" else "$rupees spent")
            .setContentText(if (known != null) "Looks like ${ICONS[known] ?: ""} $known. Pick one, or type any category under Other." else "What was this for? Pick one, or type any category under Other.")
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
        choices.forEachIndexed { i, cat ->
            val intent = Intent(ctx, QuickLabelReceiver::class.java)
                .putExtra("id", "$time-$i").putExtra("time", time).putExtra("amount", amount)
                .putExtra("category", cat).putExtra("payee", name).putExtra("notifId", id)
            val pi = PendingIntent.getBroadcast(ctx, id * 4 + i, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.addAction(0, "${ICONS[cat] ?: ""} $cat".trim(), pi)
        }
        // Third button: type any category (existing or new) right in the notification
        val typeIntent = Intent(ctx, QuickLabelReceiver::class.java)
            .putExtra("id", "$time-typed").putExtra("time", time).putExtra("amount", amount)
            .putExtra("payee", name).putExtra("notifId", id)
        // Must be mutable so Android can attach the typed text
        val typePi = PendingIntent.getBroadcast(ctx, id * 4 + 3, typeIntent, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val input = androidx.core.app.RemoteInput.Builder(TYPED_KEY).setLabel("Category, e.g. Pets").build()
        b.addAction(
            NotificationCompat.Action.Builder(0, "✏️ Other…", typePi).addRemoteInput(input).setAllowGeneratedReplies(false).build(),
        )
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED ||
            android.os.Build.VERSION.SDK_INT < 33
        ) NotificationManagerCompat.from(ctx).notify(id, b.build())
    }

    @Synchronized
    fun addPending(ctx: Context, id: String, time: Long, amount: Double, category: String, payee: String?) {
        val p = prefs(ctx)
        val arr = runCatching { JSONArray(p.getString("pending", "[]")) }.getOrDefault(JSONArray())
        arr.put(JSONObject().put("id", id).put("time", time).put("amount", amount).put("category", category))
        // Remember the choice so the same payee is suggested first next time, even before the app is opened
        val prof = profile(ctx)
        if (payee != null && !payee.startsWith("*")) {
            val known = prof.optJSONObject("known") ?: JSONObject().also { prof.put("known", it) }
            known.put(quickKey(payee), category)
        }
        p.edit().putString("pending", arr.toString()).putString("profile", prof.toString()).apply()
    }

    @Synchronized
    fun pending(ctx: Context): String = prefs(ctx).getString("pending", "[]")!!

    @Synchronized
    fun ack(ctx: Context, idsJson: String) {
        val ids = runCatching { JSONArray(idsJson) }.getOrNull() ?: return
        val done = List(ids.length()) { ids.getString(it) }.toSet()
        val arr = runCatching { JSONArray(pending(ctx)) }.getOrDefault(JSONArray())
        val keep = JSONArray()
        for (i in 0 until arr.length()) arr.getJSONObject(i).let { if (it.optString("id") !in done) keep.put(it) }
        prefs(ctx).edit().putString("pending", keep.toString()).apply()
    }
}

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        // Long SMS arrive in parts; join them per sender
        Telephony.Sms.Intents.getMessagesFromIntent(intent)
            .groupBy { it.originatingAddress.orEmpty() }
            .forEach { (sender, parts) -> SpendAlerts.onSms(ctx, sender, parts.joinToString("") { it.messageBody.orEmpty() }) }
    }
}

class QuickLabelReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val typed = androidx.core.app.RemoteInput.getResultsFromIntent(intent)?.getCharSequence(SpendAlerts.TYPED_KEY)
            ?.toString()?.trim()?.replace(Regex("\\s+"), " ")?.take(24)?.takeIf { it.isNotEmpty() }
        val category = typed ?: intent.getStringExtra("category") ?: return
        SpendAlerts.addPending(
            ctx, intent.getStringExtra("id") ?: return, intent.getLongExtra("time", 0),
            intent.getDoubleExtra("amount", 0.0), category, intent.getStringExtra("payee"),
        )
        NotificationManagerCompat.from(ctx).cancel(intent.getIntExtra("notifId", 0))
    }
}
