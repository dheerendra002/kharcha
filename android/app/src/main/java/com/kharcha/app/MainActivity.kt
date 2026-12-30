package com.kharcha.app

import android.annotation.SuppressLint
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private var resumedOnce = false
    // Payment to open, set when the app is launched from a spend notification; read once by the web UI
    @Volatile var openRequest: String? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val smsPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        js("window.kharchaOnPermission && kharchaOnPermission()")
    }
    private val contactsPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        js("window.kharchaResume && kharchaResume()")
    }
    private val alertPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        SpendAlerts.setEnabled(this, granted[android.Manifest.permission.RECEIVE_SMS] == true)
        js("window.kharchaResume && kharchaResume()")
    }
    private val pickFile = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        fileCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        takeOpenRequest(intent)
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val bg = Color.parseColor(if (dark) "#0e1116" else "#f4f6f8")

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).apply {
            setBackgroundColor(bg)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    loader.shouldInterceptRequest(request.url)

                // Only the bundled app may load; the JS bridge must never be exposed to other pages
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    request.url.host != APP_HOST
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams,
                ): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    pickFile.launch("*/*")
                    return true
                }
            }
            addJavascriptInterface(NativeBridge(this@MainActivity), "KharchaNative")
        }
        // WebView ignores its own padding, so keep it inside a container that stays clear of the status and navigation bars
        val root = FrameLayout(this).apply {
            setBackgroundColor(bg)
            addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        window.decorView.setBackgroundColor(bg)
        setContentView(root)
        web.loadUrl("https://$APP_HOST/assets/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.kharchaBack ? kharchaBack() : false") { handled ->
                    if (handled != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })
    }

    // Refresh the screen when a new SMS lands while Kharcha is open (needs the RECEIVE_SMS permission from Spend alerts)
    private val newSms = object : android.content.BroadcastReceiver() {
        override fun onReceive(c: android.content.Context, i: android.content.Intent) {
            // Give the SMS app a moment to write it to the inbox before reading
            web.postDelayed({ js("window.kharchaResume && kharchaResume()") }, 2500)
        }
    }
    private var listening = false

    override fun onPause() {
        super.onPause()
        if (listening) { unregisterReceiver(newSms); listening = false }
    }

    override fun onResume() {
        super.onResume()
        if (androidx.core.content.ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECEIVE_SMS) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            androidx.core.content.ContextCompat.registerReceiver(
                this, newSms, android.content.IntentFilter(android.provider.Telephony.Sms.Intents.SMS_RECEIVED_ACTION),
                android.Manifest.permission.BROADCAST_SMS, null, androidx.core.content.ContextCompat.RECEIVER_EXPORTED,
            )
            listening = true
        }
        // Reload data when returning, e.g. after new SMS or after granting notification access
        if (resumedOnce) js("window.kharchaResume && kharchaResume()")
        resumedOnce = true
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        takeOpenRequest(intent)
    }

    private fun takeOpenRequest(i: android.content.Intent?) {
        if (i == null || !i.hasExtra(OPEN_TIME)) return
        openRequest = org.json.JSONObject().put("time", i.getLongExtra(OPEN_TIME, 0)).put("amount", i.getDoubleExtra(OPEN_AMOUNT, 0.0)).toString()
        i.removeExtra(OPEN_TIME)
    }

    fun requestSms() = smsPermission.launch(android.Manifest.permission.READ_SMS)

    fun requestSpendAlerts() = alertPermissions.launch(
        listOfNotNull(
            android.Manifest.permission.RECEIVE_SMS,
            if (android.os.Build.VERSION.SDK_INT >= 33) android.Manifest.permission.POST_NOTIFICATIONS else null,
        ).toTypedArray(),
    )

    fun requestContacts() = contactsPermission.launch(android.Manifest.permission.READ_CONTACTS)

    private fun js(code: String) = web.post { web.evaluateJavascript(code, null) }

    companion object {
        const val OPEN_TIME = "kharcha.open_time"
        const val OPEN_AMOUNT = "kharcha.open_amount"
        private const val APP_HOST = "appassets.androidplatform.net"
    }
}
