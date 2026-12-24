// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class WebAssetCache(
    context: Context,
    private val appUrl: String,
) {
    private val appCtx = context.applicationContext
    private val rootDir = File(appCtx.filesDir, "web_cache").apply { mkdirs() }
    private val filesDir = File(rootDir, "files").apply { mkdirs() }
    private val indexFile = File(rootDir, "index.html")
    private val metaFile = File(rootDir, "_meta.json")
    private val bgExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "ec-web-cache").apply { isDaemon = true }
    }
    private val dlPool = Executors.newFixedThreadPool(6) { r ->
        Thread(r, "ec-web-dl").apply { isDaemon = true }
    }
    private val syncing = AtomicBoolean(false)
    private val metaLock = Any()

    private val parsedUri: Uri? by lazy { runCatching { Uri.parse(appUrl) }.getOrNull() }
    private val allowedHost: String? by lazy { parsedUri?.host }
    private val origin: String by lazy {
        val u = parsedUri
        if (u != null && !u.scheme.isNullOrBlank() && !u.authority.isNullOrBlank()) {
            "${u.scheme}://${u.authority}"
        } else {
            appUrl.trimEnd('/')
        }
    }

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        if (!request.method.equals("GET", ignoreCase = true)) return null
        val uri = request.url ?: return null
        val host = allowedHost ?: return null
        if (!uri.host.equals(host, ignoreCase = true)) return null
        val path = uri.path ?: "/"

        if (isExcludedPath(path)) return null
        if (isSpaNavigation(request, path)) return handleIndexHtml()
        if (path.startsWith("/assets/")) return handleStaticFile(path, uri.toString())
        if (isCacheableStaticPath(path)) return handleStaticFile(path, uri.toString())
        return null
    }

    private fun isExcludedPath(path: String): Boolean {
        return path.startsWith("/api/") ||
            path == "/api" ||
            path.startsWith("/api-proxy/") ||
            path.startsWith("/media/") ||
            path.startsWith("/__echoclip_offline__/") ||
            path == "/sw.js"
    }

    private fun isSpaNavigation(request: WebResourceRequest, path: String): Boolean {
        if (!request.isForMainFrame) return false
        if (path == "/" || path == "/index.html") return true
        val lastSeg = path.substringAfterLast('/')
        return !lastSeg.contains('.')
    }

    private fun isCacheableStaticPath(path: String): Boolean {
        return path.startsWith("/avatars/") ||
            path == "/registerSW.js" ||
            path == "/manifest.webmanifest" ||
            path == "/favicon.svg" ||
            path == "/app-shell-manifest.json" ||
            path.startsWith("/logo-") ||
            path.startsWith("/icon-")
    }

    @Suppress("DEPRECATION")
    fun isNetworkAvailable(): Boolean {
        val cm = appCtx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return false
        // When a VPN (e.g. Clash/Mihomo) stays up after Wi-Fi & mobile data are turned off,
        // activeNetwork may still point to the VPN tun interface; verify a physical network exists.
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
            val hasPhysical = cm.allNetworks.any { n ->
                val c = cm.getNetworkCapabilities(n) ?: return@any false
                c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    !c.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                        c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                        c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
            }
            if (!hasPhysical) return false
        }
        return true
    }

    fun ensurePrewarmed() {
        if (!isNetworkAvailable()) return
        val hasCached = indexFile.exists() && indexFile.length() > 0L
        val meta = readMeta()
        if (!hasCached || !meta.optBoolean("manifestSynced", false)) {
            scheduleManifestSync(forcePublic = !hasCached, alsoRefreshIndex = !hasCached)
        }
    }

    private fun handleIndexHtml(): WebResourceResponse? {
        val hasCached = indexFile.exists() && indexFile.length() > 0L
        if (!isNetworkAvailable()) {
            return if (hasCached) fileResponse(indexFile, "/index.html") else null
        }
        val meta = readMeta()
        val savedEtag = if (hasCached) meta.optString("etag", "") else ""
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$origin/").openConnection() as HttpURLConnection).apply {
                connectTimeout = if (hasCached) 1200 else 6000
                readTimeout = if (hasCached) 1500 else 8000
                instanceFollowRedirects = true
                useCaches = false
                setRequestProperty("User-Agent", "EchoClipAndroid/${BuildConfig.VERSION_NAME}")
                setRequestProperty("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")
                if (savedEtag.isNotBlank()) setRequestProperty("If-None-Match", savedEtag)
            }
            val code = conn.responseCode
            if (code == 304 && hasCached) {
                if (!meta.optBoolean("manifestSynced", false)) scheduleManifestSync(forcePublic = false)
                return fileResponse(indexFile, "/index.html")
            }
            if (code == 200) {
                val bytes = conn.inputStream.use { it.readBytes() }
                val headSample = String(bytes, 0, minOf(bytes.size, 512), Charsets.UTF_8).lowercase()
                if (headSample.contains("<!doctype html") || headSample.contains("<html")) {
                    writeAtomic(indexFile, bytes)
                    val newEtag = conn.getHeaderField("ETag").orEmpty()
                    writeMeta(JSONObject().apply {
                        put("etag", newEtag)
                        put("updatedAt", System.currentTimeMillis())
                        put("manifestSynced", false)
                    })
                    scheduleManifestSync(forcePublic = true)
                    return fileResponse(indexFile, "/index.html")
                }
            }
        } catch (_: Throwable) {
            // Fall back to cached index.html below when offline or slow network
        } finally {
            runCatching { conn?.disconnect() }
        }
        return if (hasCached) fileResponse(indexFile, "/index.html") else null
    }

    private fun handleStaticFile(path: String, fullUrl: String): WebResourceResponse? {
        val target = safeLocalFile(path) ?: return null
        if (target.exists() && target.length() > 0L) {
            return fileResponse(target, path)
        }
        if (!isNetworkAvailable()) return null
        return if (downloadToFile(fullUrl, target, 8000, 12000)) {
            fileResponse(target, path)
        } else {
            null
        }
    }

    private fun scheduleManifestSync(forcePublic: Boolean, alsoRefreshIndex: Boolean = false) {
        if (!syncing.compareAndSet(false, true)) return
        bgExecutor.execute {
            try {
                if (alsoRefreshIndex && (!indexFile.exists() || indexFile.length() <= 0L)) {
                    downloadIndexQuietly()
                }
                syncFromManifest(forcePublic)
            } catch (_: Throwable) {
            } finally {
                syncing.set(false)
            }
        }
    }

    private fun downloadIndexQuietly() {
        if (!isNetworkAvailable()) return
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$origin/").openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 8000
                instanceFollowRedirects = true
                useCaches = false
                setRequestProperty("User-Agent", "EchoClipAndroid/${BuildConfig.VERSION_NAME}")
            }
            if (conn.responseCode != 200) return
            val bytes = conn.inputStream.use { it.readBytes() }
            val head = String(bytes, 0, minOf(bytes.size, 512), Charsets.UTF_8).lowercase()
            if (head.contains("<!doctype html") || head.contains("<html")) {
                writeAtomic(indexFile, bytes)
                val meta = readMeta()
                meta.put("etag", conn.getHeaderField("ETag").orEmpty())
                meta.put("updatedAt", System.currentTimeMillis())
                writeMeta(meta)
            }
        } catch (_: Throwable) {
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun syncFromManifest(forcePublic: Boolean) {
        if (!isNetworkAvailable()) return
        val manifestFile = safeLocalFile("/app-shell-manifest.json") ?: return
        if (!downloadToFile("$origin/app-shell-manifest.json", manifestFile, 4000, 8000)) return
        val json = runCatching { JSONObject(manifestFile.readText(Charsets.UTF_8)) }.getOrNull() ?: return

        val keepAssetPaths = HashSet<String>()
        val jobs = ArrayList<Pair<String, File>>()
        val assetsArr = json.optJSONArray("assets") ?: JSONArray()
        for (i in 0 until assetsArr.length()) {
            val raw = assetsArr.optString(i).trim()
            if (!raw.startsWith("/assets/")) continue
            val cleanPath = raw.substringBefore('?')
            keepAssetPaths.add(cleanPath)
            val file = safeLocalFile(cleanPath) ?: continue
            if (!file.exists() || file.length() <= 0L) {
                jobs.add("$origin$raw" to file)
            }
        }

        val pubArr = json.optJSONArray("publicFiles") ?: JSONArray()
        for (i in 0 until pubArr.length()) {
            val raw = pubArr.optString(i).trim()
            if (!raw.startsWith("/")) continue
            val cleanPath = raw.substringBefore('?')
            val file = safeLocalFile(cleanPath) ?: continue
            if (forcePublic || !file.exists() || file.length() <= 0L) {
                jobs.add("$origin$raw" to file)
            }
        }

        val allOk = AtomicBoolean(true)
        if (jobs.isNotEmpty()) {
            val futures = jobs.map { (url, file) ->
                dlPool.submit {
                    if (!isNetworkAvailable() || !downloadToFile(url, file, 5000, 10000)) {
                        allOk.set(false)
                    }
                }
            }
            futures.forEach { f -> runCatching { f.get() }.onFailure { allOk.set(false) } }
        }

        // Prune obsolete hashed assets from previous builds once all new assets succeeded
        if (allOk.get() && keepAssetPaths.isNotEmpty()) {
            val assetsDir = File(filesDir, "assets")
            assetsDir.listFiles()?.forEach { f ->
                if (f.isFile && !f.name.endsWith(".tmp") && "/assets/${f.name}" !in keepAssetPaths) {
                    runCatching { f.delete() }
                }
            }
            val meta = readMeta()
            meta.put("manifestSynced", true)
            meta.put("manifestVersion", json.optString("version", ""))
            meta.put("expectedCount", keepAssetPaths.size + pubArr.length() + 1)
            writeMeta(meta)
        }
    }

    private fun downloadToFile(urlStr: String, target: File, connectMs: Int, readMs: Int): Boolean {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = connectMs
                readTimeout = readMs
                instanceFollowRedirects = true
                useCaches = false
                setRequestProperty("User-Agent", "EchoClipAndroid/${BuildConfig.VERSION_NAME}")
            }
            if (conn.responseCode != 200) return false
            val bytes = conn.inputStream.use { it.readBytes() }
            if (bytes.isEmpty()) return false
            writeAtomic(target, bytes)
            return true
        } catch (_: Throwable) {
            return false
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun writeAtomic(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${Thread.currentThread().id}.tmp")
        try {
            FileOutputStream(tmp).use { it.write(bytes) }
            if (target.exists()) target.delete()
            if (!tmp.renameTo(target)) {
                FileOutputStream(target).use { it.write(bytes) }
                tmp.delete()
            }
        } catch (t: Throwable) {
            runCatching { tmp.delete() }
            throw t
        }
    }

    private fun safeLocalFile(urlPath: String): File? {
        val clean = urlPath.substringBefore('?').trim()
        if (!clean.startsWith("/") || clean.contains("..") || clean.contains('\\')) return null
        val rel = clean.removePrefix("/")
        if (rel.isEmpty() || rel == "index.html") return indexFile
        val f = File(filesDir, rel)
        val baseCanon = runCatching { filesDir.canonicalPath }.getOrNull() ?: return null
        val fileCanon = runCatching { f.canonicalPath }.getOrNull() ?: return null
        if (!fileCanon.startsWith(baseCanon + File.separator)) return null
        return f
    }

    private fun fileResponse(file: File, path: String): WebResourceResponse {
        val (mime, encoding) = mimeForPath(path)
        val headers = HashMap<String, String>()
        headers["Content-Length"] = file.length().toString()
        headers["Cache-Control"] = if (path.startsWith("/assets/")) "public, max-age=31536000, immutable" else "no-cache"
        return WebResourceResponse(mime, encoding, 200, "OK", headers, FileInputStream(file))
    }

    private fun mimeForPath(path: String): Pair<String, String?> {
        val lower = path.substringBefore('?').lowercase()
        return when {
            lower.endsWith(".html") || lower == "/" -> "text/html" to "utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript" to "utf-8"
            lower.endsWith(".css") -> "text/css" to "utf-8"
            lower.endsWith(".svg") -> "image/svg+xml" to "utf-8"
            lower.endsWith(".webmanifest") -> "application/manifest+json" to "utf-8"
            lower.endsWith(".json") -> "application/json" to "utf-8"
            lower.endsWith(".png") -> "image/png" to null
            lower.endsWith(".webp") -> "image/webp" to null
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg" to null
            lower.endsWith(".ico") -> "image/x-icon" to null
            lower.endsWith(".woff2") -> "font/woff2" to null
            lower.endsWith(".woff") -> "font/woff" to null
            else -> "application/octet-stream" to null
        }
    }

    private fun readMeta(): JSONObject = synchronized(metaLock) {
        if (!metaFile.exists()) return JSONObject()
        return runCatching { JSONObject(metaFile.readText(Charsets.UTF_8)) }.getOrDefault(JSONObject())
    }

    private fun writeMeta(obj: JSONObject) = synchronized(metaLock) {
        runCatching { writeAtomic(metaFile, obj.toString().toByteArray(Charsets.UTF_8)) }
    }

    fun getStats(): JSONObject {
        var count = 0
        var total = 0L
        fun walk(dir: File) {
            dir.listFiles()?.forEach { f ->
                if (f.isDirectory) {
                    walk(f)
                } else if (f.isFile && f.name != "_meta.json" && !f.name.endsWith(".tmp")) {
                    count++
                    total += f.length()
                }
            }
        }
        walk(rootDir)
        val meta = readMeta()
        return JSONObject().apply {
            put("fileCount", count)
            put("totalBytes", total)
            put("ready", indexFile.exists() && indexFile.length() > 0L)
            put("manifestSynced", meta.optBoolean("manifestSynced", false))
            put("syncing", syncing.get())
        }
    }

    fun clearAll(): Boolean {
        return runCatching {
            rootDir.listFiles()?.forEach { it.deleteRecursively() }
            filesDir.mkdirs()
            true
        }.getOrDefault(false)
    }

    fun shutdown() {
        bgExecutor.shutdownNow()
        dlPool.shutdownNow()
    }
}
