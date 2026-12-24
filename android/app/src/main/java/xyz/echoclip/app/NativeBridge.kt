// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.content.Context
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import java.util.Locale

class NativeBridge(
    context: Context,
    private val offlineManager: OfflineMediaManager,
    private val webAssetCache: WebAssetCache,
    private val onThemeChanged: (String?, Boolean) -> Unit,
    private val onReloadRequested: () -> Unit,
    private val onAppReadyCallback: () -> Unit,
) : TextToSpeech.OnInitListener {

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady = false

    init {
        try {
            tts = TextToSpeech(context.applicationContext, this)
        } catch (_: Throwable) {
            tts = null
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val res = tts?.setLanguage(Locale.US)
            ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
        }
    }

    @JavascriptInterface
    fun setTheme(isDark: Boolean) {
        onThemeChanged(null, isDark)
    }

    @JavascriptInterface
    fun setThemeMode(mode: String?, isDark: Boolean) {
        onThemeChanged(mode, isDark)
    }

    @JavascriptInterface
    fun onAppReady() {
        onAppReadyCallback()
    }

    @JavascriptInterface
    fun speak(text: String, rate: Float) {
        val engine = tts ?: return
        if (!ttsReady || text.isBlank()) return
        try {
            engine.setSpeechRate(rate.coerceIn(0.5f, 1.5f))
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ec_${System.nanoTime()}")
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun reloadApp() {
        onReloadRequested()
    }

    @JavascriptInterface
    fun getOfflineCapabilities(): String =
        "{\"supported\":true,\"version\":2,\"webAssetCache\":true,\"loopbackMedia\":true}"

    @JavascriptInterface
    fun getOfflineStatus(episode: Int): String = offlineManager.getEpisodeStatus(episode).toString()

    @JavascriptInterface
    fun getOfflineEpisodeData(episode: Int): String = offlineManager.getEpisodeData(episode)

    @JavascriptInterface
    fun saveOfflineEpisodeData(episode: Int, episodeJson: String, coverUrl: String): Boolean =
        offlineManager.saveEpisodeData(episode, episodeJson, coverUrl)

    @JavascriptInterface
    fun listOfflineCache(): String = offlineManager.listAll().toString()

    @JavascriptInterface
    fun downloadEpisode(payloadJson: String): String = offlineManager.startDownload(payloadJson).toString()

    @JavascriptInterface
    fun cancelDownload(episode: Int): Boolean = offlineManager.cancelDownload(episode)

    @JavascriptInterface
    fun deleteOfflineEpisode(episode: Int): Boolean = offlineManager.deleteEpisode(episode)

    @JavascriptInterface
    fun clearOfflineCache(): Boolean = offlineManager.clearAll()

    @JavascriptInterface
    fun getWebAssetCacheStats(): String = webAssetCache.getStats().toString()

    @JavascriptInterface
    fun clearWebAssetCache(): Boolean = webAssetCache.clearAll()

    @JavascriptInterface
    fun isOnline(): Boolean = webAssetCache.isNetworkAvailable()

    fun shutdown() {
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Throwable) {
        }
        tts = null
        ttsReady = false
    }
}
