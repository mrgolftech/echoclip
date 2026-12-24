// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.RandomAccessFile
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
    companion object {
        const val PATH_PREFIX = "/__echoclip_offline__/ep/"
        private val PATH_REGEX = Regex("^/__echoclip_offline__/ep/(\\d+)/video\\.mp4$")
    }

    private data class DownloadTask(
        val episode: Int,
        val title: String,
        val cover: String,
        val videoUrl: String,
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        @Volatile var progress: Int = 0,
        @Volatile var downloadedBytes: Long = 0L,
        @Volatile var totalBytes: Long = 0L,
        @Volatile var connection: HttpURLConnection? = null,
    )

    private val baseDir = File(context.applicationContext.filesDir, "offline_media").apply { mkdirs() }
    private val executor = Executors.newFixedThreadPool(2)
    private val activeTasks = ConcurrentHashMap<Int, DownloadTask>()

    private val baseOrigin: String by lazy {
        runCatching {
            val u = Uri.parse(appUrl)
            "${u.scheme ?: "https"}://${u.authority}"
        }.getOrDefault("https://localhost")
    }

    fun localMediaUrl(episode: Int): String = "$baseOrigin${PATH_PREFIX}$episode/video.mp4"

    private fun epDir(episode: Int): File = File(baseDir, "ep_$episode")
    private fun videoFile(episode: Int): File = File(epDir(episode), "video.mp4")
    private fun partFile(episode: Int): File = File(epDir(episode), "video.mp4.part")
    private fun metaFile(episode: Int): File = File(epDir(episode), "meta.json")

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
            return JSONObject().apply {
                put("episode", episode)
                put("status", "cached")
                put("progress", 100)
                put("sizeBytes", vf.length())
                put("cachedAt", meta?.optLong("cachedAt", vf.lastModified()) ?: vf.lastModified())
                put("title", meta?.optString("title", "") ?: "")
                put("cover", meta?.optString("cover", "") ?: "")
                put("videoUrl", meta?.optString("videoUrl", "") ?: "")
                put("localUrl", localMediaUrl(episode))
            }
        }
        return JSONObject().apply {
            put("episode", episode)
            put("status", "none")
            put("progress", 0)
        }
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
        if (episode <= 0 || (!videoUrl.startsWith("http://") && !videoUrl.startsWith("https://"))) {
            return JSONObject().put("episode", episode).put("status", "error").put("message", "视频地址无效")
        }
        val cur = getEpisodeStatus(episode)
        if (cur.optString("status") == "cached" && cur.optString("videoUrl") == videoUrl) return cur
        if (cur.optString("status") == "downloading") return cur

        val task = DownloadTask(episode, title, cover, videoUrl)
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
                if (existing > 0L) setRequestProperty("Range", "bytes=$existing-")
            }
            task.connection = conn
            val code = conn.responseCode
            if (code !in listOf(200, 206)) {
                if (code == 416 && existing > 0L) {
                    part.delete()
                }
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
            val meta = JSONObject().apply {
                put("episode", task.episode); put("title", task.title); put("cover", task.cover)
                put("videoUrl", task.videoUrl); put("sizeBytes", finalFile.length())
                put("cachedAt", System.currentTimeMillis())
            }
            metaFile(task.episode).writeText(meta.toString(), Charsets.UTF_8)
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

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val isHead = request.method.equals("HEAD", ignoreCase = true)
        if (!isHead && !request.method.equals("GET", ignoreCase = true)) return null
        val path = request.url?.path ?: return null
        val m = PATH_REGEX.matchEntire(path) ?: return null
        val ep = m.groupValues[1].toIntOrNull() ?: return null
        val file = videoFile(ep)
        if (!file.exists() || file.length() <= 0L) return null

        val fileLen = file.length()
        if (isHead) {
            val headers = mapOf(
                "Accept-Ranges" to "bytes",
                "Content-Length" to fileLen.toString(),
                "Cache-Control" to "no-store",
            )
            return WebResourceResponse(
                "video/mp4",
                null,
                200,
                "OK",
                headers,
                java.io.ByteArrayInputStream(ByteArray(0)),
            )
        }
        val rangeHeader = request.requestHeaders?.entries
            ?.firstOrNull { it.key.equals("Range", ignoreCase = true) }
            ?.value?.trim()

        if (rangeHeader.isNullOrEmpty() || !rangeHeader.startsWith("bytes=", ignoreCase = true)) {
            val headers = mapOf(
                "Accept-Ranges" to "bytes",
                "Content-Length" to fileLen.toString(),
                "Cache-Control" to "no-store",
            )
            return WebResourceResponse("video/mp4", null, 200, "OK", headers, FileInputStream(file))
        }

        val spec = rangeHeader.substring(6).substringBefore(',').trim()
        val dash = spec.indexOf('-')
        if (dash < 0) return null
        val startStr = spec.substring(0, dash).trim()
        val endStr = spec.substring(dash + 1).trim()
        val start: Long
        val end: Long
        if (startStr.isEmpty()) {
            val suffix = endStr.toLongOrNull() ?: return null
            if (suffix <= 0L) return rangeNotSatisfiable(fileLen)
            start = (fileLen - suffix).coerceAtLeast(0L)
            end = fileLen - 1L
        } else {
            start = startStr.toLongOrNull() ?: return null
            end = (endStr.toLongOrNull() ?: (fileLen - 1L)).coerceAtMost(fileLen - 1L)
        }
        if (start < 0L || start >= fileLen || start > end) return rangeNotSatisfiable(fileLen)

        val contentLen = end - start + 1L
        val headers = mapOf(
            "Accept-Ranges" to "bytes",
            "Content-Range" to "bytes $start-$end/$fileLen",
            "Content-Length" to contentLen.toString(),
            "Cache-Control" to "no-store",
        )
        return WebResourceResponse(
            "video/mp4",
            null,
            206,
            "Partial Content",
            headers,
            BoundedFileInputStream(file, start, contentLen),
        )
    }

    private fun rangeNotSatisfiable(fileLen: Long): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            416,
            "Range Not Satisfiable",
            mapOf("Content-Range" to "bytes */$fileLen"),
            java.io.ByteArrayInputStream(ByteArray(0)),
        )
    }

    fun shutdown() {
        activeTasks.values.forEach { task ->
            task.cancelled.set(true)
            runCatching { task.connection?.disconnect() }
        }
        activeTasks.clear()
        executor.shutdownNow()
    }

    private class BoundedFileInputStream(file: File, offset: Long, length: Long) : InputStream() {
        private val raf = RandomAccessFile(file, "r").apply { seek(offset) }
        private var remaining = length

        override fun read(): Int {
            if (remaining <= 0L) return -1
            val b = raf.read()
            if (b != -1) remaining--
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (remaining <= 0L) return -1
            val toRead = minOf(len.toLong(), remaining).toInt()
            val n = raf.read(b, off, toRead)
            if (n > 0) remaining -= n
            return n
        }

        override fun available(): Int = remaining.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

        override fun close() {
            runCatching { raf.close() }
        }
    }
}
