// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var bridge: NativeBridge
    private lateinit var offlineManager: OfflineMediaManager
    private lateinit var webAssetCache: WebAssetCache
    private var splashOverlay: SplashOverlayView? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private val splashTimeoutRunnable = Runnable { dismissSplash(immediate = false) }

    private var currentIsDark = false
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
        // Hand off immediately from the static OS splash to our branded animated SplashOverlayView
        splash.setKeepOnScreenCondition { false }
        splash.setOnExitAnimationListener { provider ->
            provider.remove()
        }
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        currentIsDark = ThemePrefs.resolveIsDark(this)

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(if (currentIsDark) Color.parseColor("#0F0F0F") else Color.WHITE)
        }

        webContainer = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            splashOverlay?.updateBottomInset(bars.bottom)
            if (customView != null) {
                webContainer.setPadding(0, 0, 0, 0)
            } else {
                val safe = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        or WindowInsetsCompat.Type.displayCutout()
                        or WindowInsetsCompat.Type.ime()
                )
                webContainer.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            }
            insets
        }

        webView = createWebView()
        webContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        rootContainer.addView(webContainer)

        val overlay = SplashOverlayView(this, currentIsDark)
        splashOverlay = overlay
        rootContainer.addView(
            overlay,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        applySystemBars(currentIsDark)
        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)
        setupBackHandler()

        // Safety cap so splash never hangs indefinitely on slow networks
        mainHandler.postDelayed(splashTimeoutRunnable, 2800L)
        webView.loadUrl(BuildConfig.APP_URL)
    }

    private fun dismissSplash(immediate: Boolean) {
        mainHandler.removeCallbacks(splashTimeoutRunnable)
        val overlay = splashOverlay ?: return
        overlay.dismiss(immediate = immediate) {
            if (splashOverlay === overlay) {
                splashOverlay = null
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val wv = WebView(this)
        wv.setBackgroundColor(if (currentIsDark) Color.parseColor("#0F0F0F") else Color.WHITE)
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
        s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        s.userAgentString = "${s.userAgentString} EchoClipAndroid/${BuildConfig.VERSION_NAME}"

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(wv, true)
        }

        webAssetCache = WebAssetCache(
            context = this,
            appUrl = BuildConfig.APP_URL,
        )
        runCatching {
            ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
                override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
                    return webAssetCache.intercept(request)
                }
            })
        }
        webAssetCache.ensurePrewarmed()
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
            webAssetCache = webAssetCache,
            onThemeChanged = { mode, isDark ->
                ThemePrefs.save(this, mode, isDark)
                runOnUiThread {
                    currentIsDark = isDark
                    applySystemBars(isDark)
                    splashOverlay?.applyTheme(isDark)
                    if (::webView.isInitialized) {
                        webView.setBackgroundColor(if (isDark) Color.parseColor("#0F0F0F") else Color.WHITE)
                    }
                    val targetNightMode = ThemePrefs.resolveNightMode(this)
                    if (AppCompatDelegate.getDefaultNightMode() != targetNightMode) {
                        AppCompatDelegate.setDefaultNightMode(targetNightMode)
                    }
                }
            },
            onReloadRequested = {
                runOnUiThread {
                    webView.loadUrl(lastLoadedUrl.ifBlank { BuildConfig.APP_URL })
                }
            },
            onAppReadyCallback = {
                runOnUiThread { dismissSplash(immediate = false) }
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
            webAssetCache.intercept(request)?.let { return it }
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

        override fun onPageCommitVisible(view: WebView, url: String?) {
            super.onPageCommitVisible(view, url)
            if (url != null && url.startsWith("http")) {
                lastLoadedUrl = url
            }
            // Give React a tiny window to invoke onAppReady(); otherwise smoothly dismiss
            mainHandler.postDelayed({ dismissSplash(immediate = false) }, 320L)
        }

        override fun onPageFinished(view: WebView, url: String?) {
            super.onPageFinished(view, url)
            if (url != null && url.startsWith("http")) {
                lastLoadedUrl = url
            }
            dismissSplash(immediate = false)
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError,
        ) {
            if (request.isForMainFrame) {
                dismissSplash(immediate = true)
                view.loadUrl("file:///android_asset/offline.html")
            }
        }
    }

    private fun createWebChromeClient() = object : WebChromeClient() {
        override fun getDefaultVideoPoster(): Bitmap {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }

        override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
            if (isFinishing || isDestroyed) {
                result.cancel()
                return true
            }
            AlertDialog.Builder(this@MainActivity)
                .setTitle(R.string.app_name)
                .setMessage(message.orEmpty())
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
            if (isFinishing || isDestroyed) {
                result.cancel()
                return true
            }
            AlertDialog.Builder(this@MainActivity)
                .setTitle(R.string.app_name)
                .setMessage(message.orEmpty())
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        override fun onJsPrompt(
            view: WebView?,
            url: String?,
            message: String?,
            defaultValue: String?,
            result: JsPromptResult,
        ): Boolean {
            if (isFinishing || isDestroyed) {
                result.cancel()
                return true
            }
            val input = EditText(this@MainActivity).apply {
                setText(defaultValue.orEmpty())
                setSelection(text?.length ?: 0)
            }
            val pad = (20 * resources.displayMetrics.density).toInt()
            val wrap = FrameLayout(this@MainActivity).apply {
                setPadding(pad, pad / 2, pad, 0)
                addView(input)
            }
            AlertDialog.Builder(this@MainActivity)
                .setTitle(R.string.app_name)
                .setMessage(message.orEmpty())
                .setView(wrap)
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm(input.text?.toString().orEmpty()) }
                .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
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
            webContainer.setPadding(0, 0, 0, 0)
            webContainer.visibility = View.GONE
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
        webContainer.visibility = View.VISIBLE
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        WindowInsetsControllerCompat(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(rootContainer)
    }

    @Suppress("DEPRECATION")
    private fun applySystemBars(isDark: Boolean) {
        val bg = if (isDark) Color.parseColor("#0F0F0F") else Color.WHITE
        val barColor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Color.TRANSPARENT else bg
        window.statusBarColor = barColor
        window.navigationBarColor = barColor
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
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
        mainHandler.removeCallbacksAndMessages(null)
        exitFullScreen()
        if (::webAssetCache.isInitialized) webAssetCache.shutdown()
        if (::offlineManager.isInitialized) offlineManager.shutdown()
        if (::bridge.isInitialized) bridge.shutdown()
        if (::webView.isInitialized) {
            webContainer.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }
}
