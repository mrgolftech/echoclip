// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var bridge: NativeBridge
    private lateinit var offlineManager: OfflineMediaManager

    private var firstPaintDone = false
    private var launchElapsedMs = 0L
    private var lastBackPressMs = 0L
    private var lastLoadedUrl = BuildConfig.APP_URL
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var pendingPermissionRequest: PermissionRequest? = null

    private val allowedHost: String? by lazy {
        runCatching { Uri.parse(BuildConfig.APP_URL).host }.getOrNull()
    }

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingPermissionRequest
        pendingPermissionRequest = null
        if (req != null) {
            if (granted) req.grant(req.resources) else req.deny()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        launchElapsedMs = SystemClock.elapsedRealtime()
        splash.setKeepOnScreenCondition {
            !firstPaintDone && (SystemClock.elapsedRealtime() - launchElapsedMs) < 2200L
        }
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        val sysDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applySystemBars(sysDark)

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(if (sysDark) Color.parseColor("#0F0F0F") else Color.WHITE)
        }
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, insets ->
            if (customView != null) {
                v.setPadding(0, 0, 0, 0)
            } else {
                val safe = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        or WindowInsetsCompat.Type.displayCutout()
                        or WindowInsetsCompat.Type.ime()
                )
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            }
            insets
        }
        webView = createWebView()
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)
        setupBackHandler()
        webView.loadUrl(BuildConfig.APP_URL)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val wv = WebView(this)
        wv.overScrollMode = View.OVER_SCROLL_NEVER
        wv.isVerticalScrollBarEnabled = false
        wv.isHorizontalScrollBarEnabled = false
        wv.isHapticFeedbackEnabled = false
        wv.setOnLongClickListener {
            val hit = wv.hitTestResult
            hit.type != WebView.HitTestResult.EDIT_TEXT_TYPE
        }

        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = false
        s.allowContentAccess = true
        s.setSupportZoom(false)
        s.builtInZoomControls = false
        s.displayZoomControls = false
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.userAgentString = "${s.userAgentString} EchoClipAndroid/${BuildConfig.VERSION_NAME}"

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(wv, true)
        }

        offlineManager = OfflineMediaManager(
            context = this,
            appUrl = BuildConfig.APP_URL,
            onEvent = { payloadJson ->
                runOnUiThread {
                    if (::webView.isInitialized) {
                        val js = "window.__echoclipOfflineEvent && window.__echoclipOfflineEvent($payloadJson);"
                        webView.evaluateJavascript(js, null)
                    }
                }
            },
        )
        bridge = NativeBridge(
            context = this,
            offlineManager = offlineManager,
            onThemeChanged = { isDark -> runOnUiThread { applySystemBars(isDark) } },
            onReloadRequested = {
                runOnUiThread {
                    webView.loadUrl(lastLoadedUrl.ifBlank { BuildConfig.APP_URL })
                }
            },
        )
        wv.addJavascriptInterface(bridge, "EchoClipNative")
        wv.webViewClient = createWebViewClient()
        wv.webChromeClient = createWebChromeClient()
        return wv
    }

    private fun createWebViewClient() = object : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
        ): WebResourceResponse? {
            offlineManager.intercept(request)?.let { return it }
            return super.shouldInterceptRequest(view, request)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url ?: return false
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme == "http" || scheme == "https") {
                if (uri.host.equals(allowedHost, ignoreCase = true)) {
                    lastLoadedUrl = uri.toString()
                    return false
                }
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                return true
            }
            return false
        }

        override fun onPageFinished(view: WebView, url: String?) {
            super.onPageFinished(view, url)
            if (url != null && url.startsWith("http")) {
                lastLoadedUrl = url
            }
            firstPaintDone = true
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError,
        ) {
            if (request.isForMainFrame) {
                firstPaintDone = true
                view.loadUrl("file:///android_asset/offline.html")
            }
        }
    }

    private fun createWebChromeClient() = object : WebChromeClient() {
        override fun getDefaultVideoPoster(): Bitmap {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!wantsAudio) {
                    request.deny()
                    return@runOnUiThread
                }
                val granted = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (granted) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    pendingPermissionRequest?.deny()
                    pendingPermissionRequest = request
                    audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) {
                callback.onCustomViewHidden()
                return
            }
            customView = view
            customViewCallback = callback
            rootContainer.setPadding(0, 0, 0, 0)
            webView.visibility = View.GONE
            rootContainer.addView(
                view,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            WindowInsetsControllerCompat(window, window.decorView).apply {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }

        override fun onHideCustomView() {
            exitFullScreen()
        }
    }

    private fun exitFullScreen() {
        val view = customView ?: return
        rootContainer.removeView(view)
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        webView.visibility = View.VISIBLE
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        WindowInsetsControllerCompat(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(rootContainer)
    }

    @Suppress("DEPRECATION")
    private fun applySystemBars(isDark: Boolean) {
        val bg = if (isDark) Color.parseColor("#0F0F0F") else Color.WHITE
        val barColor = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) Color.TRANSPARENT else bg
        window.statusBarColor = barColor
        window.navigationBarColor = barColor
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        if (::rootContainer.isInitialized) rootContainer.setBackgroundColor(bg)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !isDark
            isAppearanceLightNavigationBars = !isDark
        }
    }

    private fun setupBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    exitFullScreen()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){return !!(window.__echoclipHandleBack && window.__echoclipHandleBack());})()"
                ) { result ->
                    if (result == "true") return@evaluateJavascript
                    if (webView.canGoBack() && webView.url != "file:///android_asset/offline.html") {
                        webView.goBack()
                    } else {
                        val now = SystemClock.elapsedRealtime()
                        if (now - lastBackPressMs < 2000L) {
                            finish()
                        } else {
                            lastBackPressMs = now
                            Toast.makeText(this@MainActivity, R.string.press_again_to_exit, Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })
    }

    override fun onDestroy() {
        exitFullScreen()
        if (::offlineManager.isInitialized) offlineManager.shutdown()
        if (::bridge.isInitialized) bridge.shutdown()
        if (::webView.isInitialized) {
            rootContainer.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }
}
