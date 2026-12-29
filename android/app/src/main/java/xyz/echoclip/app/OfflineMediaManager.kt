// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class OfflineMediaManager(
    context: Context,
    private val appUrl: String,
    private val onEvent: (String) -> Unit,
) {
    private data class DownloadTask(
        val episode: Int,
        val title: String,
        val cover: String,
        val videoUrl: String,
        val duration: String,
        val category: String,
        val accent: String,
        val level: Int,
        val episodeData: String,
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        @Volatile var progress: Int = 0,
        @Volatile var downloadedBytes: Long = 0L,
        @Volatile var totalBytes: Long = 0L,
        @Volatile var connection: HttpURLConnection? = null,
    )

    private val baseDir = File(context.applicationContext.filesDir, "offline_media").apply { mkdirs() }
    private val executor = Executors.newFixedThreadPool(2)
    private val metaExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "ec-offline-meta").apply { isDaemon = true }
    }
    private val activeTasks = ConcurrentHashMap<Int, DownloadTask>()

    private val baseOrigin: String by lazy {
        runCatching {
            val u = Uri.parse(appUrl)
            "${u.scheme ?: "https"}://${u.authority}"
        }.getOrDefault("https://localhost")
    }

    private val mediaServer = LocalMediaServer { ep, kind -> resolveLocalMedia(ep, kind) }

    private fun resolveLocalMedia(episode: Int, kind: String): LocalMediaServer.ResolvedMedia? {
        return when (kind) {
            "video.mp4" -> {
                val f = videoFile(episode)
                if (f.exists() && f.length() > 0L) LocalMediaServer.ResolvedMedia(f, "video/mp4") else null
            }
            "cover" -> {
                val f = coverFile(episode)
                if (!f.exists() || f.length() <= 0L) return null
                val mime = readMeta(episode)?.optString("coverMime", "").orEmpty().ifBlank { "image/webp" }
                LocalMediaServer.ResolvedMedia(f, mime)
            }
            else -> null
        }
    }

    fun localMediaUrl(episode: Int): String = mediaServer.urlFor(episode, "video.mp4")

    fun localCoverUrl(episode: Int): String {
        val cf = coverFile(episode)
        return if (cf.exists() && cf.length() > 0L) mediaServer.urlFor(episode, "cover") else ""
    }

    private fun epDir(episode: Int): File = File(baseDir, "ep_$episode")
    private fun videoFile(episode: Int): File = File(epDir(episode), "video.mp4")
    private fun partFile(episode: Int): File = File(epDir(episode), "video.mp4.part")
    private fun metaFile(episode: Int): File = File(epDir(episode), "meta.json")
    private fun episodeFile(episode: Int): File = File(epDir(episode), "episode.json")
    private fun coverFile(episode: Int): File = File(epDir(episode), "cover.bin")

    private fun readMeta(episode: Int): JSONObject? {
        val f = metaFile(episode)
        if (!f.exists()) return null
        return runCatching { JSONObject(f.readText(Charsets.UTF_8)) }.getOrNull()
    }

    private fun emit(obj: JSONObject) {
        runCatching { onEvent(obj.toString()) }
    }

    fun getEpisodeStatus(episode: Int): JSONObject {
        val task = activeTasks[episode]
        if (task != null) {
            return JSONObject().apply {
                put("episode", episode)
                put("status", "downloading")
                put("progress", task.progress)
                put("downloadedBytes", task.downloadedBytes)
                put("totalBytes", task.totalBytes)
                put("title", task.title)
                put("cover", task.cover)
            }
        }
        val vf = videoFile(episode)
        if (vf.exists() && vf.length() > 0L) {
            val meta = readMeta(episode)
            val epFile = episodeFile(episode)
            val lCover = localCoverUrl(episode)
            return JSONObject().apply {
                put("episode", episode)
                put("status", "cached")
                put("progress", 100)
                put("sizeBytes", vf.length())
                put("cachedAt", meta?.optLong("cachedAt", vf.lastModified()) ?: vf.lastModified())
                put("title", meta?.optString("title", "") ?: "")
                put("cover", meta?.optString("cover", "") ?: "")
                put("localCoverUrl", lCover)
                put("duration", meta?.optString("duration", "") ?: "")
                put("category", meta?.optString("category", "") ?: "")
                put("accent", meta?.optString("accent", "") ?: "")
                put("level", meta?.optInt("level", 0) ?: 0)
                put("videoUrl", meta?.optString("videoUrl", "") ?: "")
                put("localUrl", localMediaUrl(episode))
                put("hasEpisodeData", epFile.exists() && epFile.length() > 0L)
            }
        }
        return JSONObject().apply {
            put("episode", episode)
            put("status", "none")
            put("progress", 0)
        }
    }

    fun getEpisodeData(episode: Int): String {
        if (episode <= 0) return ""
        val ef = episodeFile(episode)
        if (!ef.exists() || ef.length() <= 0L) return ""
        return runCatching {
            val obj = JSONObject(ef.readText(Charsets.UTF_8))
            val lCover = localCoverUrl(episode)
            if (lCover.isNotEmpty()) obj.put("cover", lCover)
            obj.toString()
        }.getOrDefault("")
    }

    fun saveEpisodeData(episode: Int, episodeJson: String, coverUrl: String): Boolean {
        if (episode <= 0 || episodeJson.isBlank()) return false
        val vf = videoFile(episode)
        if (!vf.exists() || vf.length() <= 0L) return false
        val parsed = runCatching { JSONObject(episodeJson) }.getOrNull() ?: return false
        return runCatching {
            writeTextAtomic(episodeFile(episode), parsed.toString())
            val meta = readMeta(episode) ?: JSONObject().put("episode", episode)
            if (parsed.optString("title").isNotBlank()) meta.put("title", parsed.optString("title"))
            if (parsed.optString("duration").isNotBlank()) meta.put("duration", parsed.optString("duration"))
            if (parsed.optString("category").isNotBlank()) meta.put("category", parsed.optString("category"))
            if (parsed.optString("accent").isNotBlank()) meta.put("accent", parsed.optString("accent"))
            if (parsed.optInt("level", 0) > 0) meta.put("level", parsed.optInt("level"))
            if (coverUrl.isNotBlank()) meta.put("cover", coverUrl)
            writeTextAtomic(metaFile(episode), meta.toString())
            val cf = coverFile(episode)
            if ((!cf.exists() || cf.length() <= 0L) && coverUrl.isNotBlank()) {
                metaExecutor.execute {
                    val mime = downloadCover(episode, coverUrl)
                    if (!mime.isNullOrBlank()) {
                        val updated = readMeta(episode) ?: meta
                        updated.put("coverMime", mime)
                        runCatching { writeTextAtomic(metaFile(episode), updated.toString()) }
                    }
                }
            }
            true
        }.getOrDefault(false)
    }

    fun listAll(): JSONObject {
        val items = mutableListOf<JSONObject>()
        var totalBytes = 0L
        var cachedCount = 0
        val seen = mutableSetOf<Int>()

        for ((ep, _) in activeTasks) {
            seen.add(ep)
            items.add(getEpisodeStatus(ep))
        }
        val dirs = baseDir.listFiles { f -> f.isDirectory && f.name.startsWith("ep_") } ?: emptyArray()
        for (dir in dirs) {
            val ep = dir.name.removePrefix("ep_").toIntOrNull() ?: continue
            if (ep in seen) continue
            val st = getEpisodeStatus(ep)
            if (st.optString("status") == "cached") {
                totalBytes += st.optLong("sizeBytes", 0L)
                cachedCount++
                items.add(st)
            }
        }
        items.sortWith(compareByDescending<JSONObject> { it.optString("status") == "downloading" }
            .thenByDescending { it.optLong("cachedAt", 0L) })

        val arr = JSONArray()
        items.forEach { arr.put(it) }
        return JSONObject().apply {
            put("totalBytes", totalBytes)
            put("cachedCount", cachedCount)
            put("items", arr)
        }
    }

    fun startDownload(payloadJson: String): JSONObject {
        val req = runCatching { JSONObject(payloadJson) }.getOrNull()
            ?: return JSONObject().put("status", "error").put("message", "参数无效")
        val episode = req.optInt("episode", -1)
        val title = req.optString("title", "")
        val cover = req.optString("cover", "")
        val videoUrl = req.optString("videoUrl", "").trim()
        val duration = req.optString("duration", "")
        val category = req.optString("category", "")
        val accent = req.optString("accent", "")
        val level = req.optInt("level", 0)
        val episodeData = req.optString("episodeData", "")
        if (episode <= 0 || (!videoUrl.startsWith("http://") && !videoUrl.startsWith("https://"))) {
            return JSONObject().put("episode", episode).put("status", "error").put("message", "视频地址无效")
        }
        val cur = getEpisodeStatus(episode)
        if (cur.optString("status") == "cached" && cur.optString("videoUrl") == videoUrl) {
            if (episodeData.isNotBlank() && !cur.optBoolean("hasEpisodeData", false)) {
                saveEpisodeData(episode, episodeData, cover)
            }
            return getEpisodeStatus(episode)
        }
        if (cur.optString("status") == "downloading") return cur

        val task = DownloadTask(episode, title, cover, videoUrl, duration, category, accent, level, episodeData)
        if (activeTasks.putIfAbsent(episode, task) != null) return getEpisodeStatus(episode)
        executor.execute { runDownload(task) }
        return getEpisodeStatus(episode)
    }

    private fun runDownload(task: DownloadTask) {
        val dir = epDir(task.episode).apply { mkdirs() }
        val part = partFile(task.episode)
        val finalFile = videoFile(task.episode)
        try {
            var existing = if (part.exists()) part.length() else 0L
            val conn = (URL(task.videoUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 30000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "EchoClipAndroid/${BuildConfig.VERSION_NAME}")
                if (task.videoUrl.startsWith(baseOrigin)) {
                    CookieManager.getInstance().getCookie(task.videoUrl)?.takeIf { it.isNotBlank() }?.let { setRequestProperty("Cookie", it) }
                }
                if (existing > 0L) setRequestProperty("Range", "bytes=$existing-")
            }
            task.connection = conn
            val code = conn.responseCode
            if (code !in listOf(200, 206)) {
                if (code == 416 && existing > 0L) part.delete()
                throw IllegalStateException("HTTP $code")
            }
            val append = (code == 206 && existing > 0L)
            if (!append) existing = 0L
            val contentLen = conn.contentLengthLong
            task.totalBytes = if (contentLen > 0L) existing + contentLen else -1L
            task.downloadedBytes = existing
            task.progress = if (task.totalBytes > 0L) ((existing * 100L) / task.totalBytes).toInt().coerceIn(0, 99) else 0
            emit(getEpisodeStatus(task.episode))

            var lastEmitMs = SystemClock.elapsedRealtime()
            var lastPct = task.progress
            conn.inputStream.use { input ->
                FileOutputStream(part, append).use { out ->
                    val buf = ByteArray(65536)
                    var read: Int
                    while (input.read(buf).also { read = it } != -1) {
                        if (task.cancelled.get()) break
                        out.write(buf, 0, read)
                        task.downloadedBytes += read
                        val pct = if (task.totalBytes > 0L) ((task.downloadedBytes * 100L) / task.totalBytes).toInt().coerceIn(0, 99) else 0
                        task.progress = pct
                        val now = SystemClock.elapsedRealtime()
                        if (pct != lastPct || now - lastEmitMs >= 250L) {
                            lastPct = pct; lastEmitMs = now
                            emit(getEpisodeStatus(task.episode))
                        }
                    }
                    out.flush()
                }
            }
            if (task.cancelled.get()) {
                part.delete()
                activeTasks.remove(task.episode, task)
                emit(JSONObject().put("episode", task.episode).put("status", "none").put("cancelled", true))
                return
            }
            if (task.totalBytes > 0L && task.downloadedBytes < task.totalBytes) {
                throw IllegalStateException("下载未完成，请重试")
            }
            if (finalFile.exists()) finalFile.delete()
            if (!part.renameTo(finalFile)) throw IllegalStateException("保存本地文件失败")
            if (task.episodeData.isNotBlank()) {
                runCatching { writeTextAtomic(episodeFile(task.episode), task.episodeData) }
            }
            val coverMime = if (task.cover.isNotBlank()) downloadCover(task.episode, task.cover) else null
            val meta = JSONObject().apply {
                put("episode", task.episode)
                put("title", task.title)
                put("cover", task.cover)
                if (!coverMime.isNullOrBlank()) put("coverMime", coverMime)
                put("duration", task.duration)
                put("category", task.category)
                put("accent", task.accent)
                put("level", task.level)
                put("videoUrl", task.videoUrl)
                put("sizeBytes", finalFile.length())
                put("cachedAt", System.currentTimeMillis())
            }
            writeTextAtomic(metaFile(task.episode), meta.toString())
            activeTasks.remove(task.episode, task)
            emit(getEpisodeStatus(task.episode))
        } catch (t: Throwable) {
            activeTasks.remove(task.episode, task)
            if (task.cancelled.get()) {
                part.delete()
                if (dir.listFiles().isNullOrEmpty()) dir.delete()
                emit(JSONObject().put("episode", task.episode).put("status", "none").put("cancelled", true))
            } else {
                emit(JSONObject().put("episode", task.episode).put("status", "error").put("message", t.message ?: "下载失败"))
            }
        } finally {
            runCatching { task.connection?.disconnect() }
            task.connection = null
        }
    }

    private fun downloadCover(episode: Int, rawUrl: String): String? {
        val resolvedUrl = when {
            rawUrl.startsWith("http://") || rawUrl.startsWith("https://") -> rawUrl
            rawUrl.startsWith("/") -> "$baseOrigin$rawUrl"
            else -> return null
        }
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(resolvedUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 10000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "EchoClipAndroid/${BuildConfig.VERSION_NAME}")
                if (resolvedUrl.startsWith(baseOrigin)) {
                    CookieManager.getInstance().getCookie(resolvedUrl)?.takeIf { it.isNotBlank() }?.let { setRequestProperty("Cookie", it) }
                }
            }
            if (conn.responseCode != 200) return null
            val bytes = conn.inputStream.use { it.readBytes() }
            if (bytes.isEmpty()) return null
            val target = coverFile(episode)
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, "cover.bin.tmp")
            FileOutputStream(tmp).use { it.write(bytes) }
            if (target.exists()) target.delete()
            if (!tmp.renameTo(target)) {
                FileOutputStream(target).use { it.write(bytes) }
                tmp.delete()
            }
            conn.contentType?.substringBefore(';')?.trim()?.ifBlank { "image/webp" } ?: "image/webp"
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun writeTextAtomic(target: File, text: String) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${Thread.currentThread().id}.tmp")
        try {
            tmp.writeText(text, Charsets.UTF_8)
            if (target.exists()) target.delete()
            if (!tmp.renameTo(target)) {
                target.writeText(text, Charsets.UTF_8)
                tmp.delete()
            }
        } catch (t: Throwable) {
            runCatching { tmp.delete() }
            throw t
        }
    }

    fun cancelDownload(episode: Int): Boolean {
        val task = activeTasks[episode] ?: return false
        task.cancelled.set(true)
        runCatching { task.connection?.disconnect() }
        return true
    }

    fun deleteEpisode(episode: Int): Boolean {
        cancelDownload(episode)
        val ok = runCatching { epDir(episode).deleteRecursively() }.getOrDefault(false)
        emit(JSONObject().put("episode", episode).put("status", "none").put("deleted", true))
        return ok
    }

    fun clearAll(): Boolean {
        activeTasks.values.forEach { task ->
            task.cancelled.set(true)
            runCatching { task.connection?.disconnect() }
        }
        activeTasks.clear()
        val ok = runCatching {
            baseDir.listFiles()?.forEach { it.deleteRecursively() }
            true
        }.getOrDefault(false)
        emit(JSONObject().put("episode", 0).put("status", "cleared"))
        return ok
    }

    fun shutdown() {
        activeTasks.values.forEach { task ->
            task.cancelled.set(true)
            runCatching { task.connection?.disconnect() }
        }
        activeTasks.clear()
        mediaServer.stop()
        executor.shutdownNow()
        metaExecutor.shutdownNow()
    }
}
