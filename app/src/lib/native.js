// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).

export function isNativeApp() {
  if (typeof window === 'undefined') return false
  return Boolean(window.EchoClipNative) || /EchoClipAndroid\//.test(navigator.userAgent || '')
}

export function isDeviceOffline() {
  if (typeof window === 'undefined') return false
  try {
    if (typeof window.EchoClipNative?.isOnline === 'function') {
      return !window.EchoClipNative.isOnline()
    }
  } catch {}
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export function syncNativeTheme(isDark, mode) {
  try {
    if (typeof window.EchoClipNative?.setThemeMode === 'function') {
      window.EchoClipNative.setThemeMode(mode || (isDark ? 'dark' : 'light'), Boolean(isDark))
    } else {
      window.EchoClipNative?.setTheme?.(Boolean(isDark))
    }
  } catch {}
}

let nativeReadyNotified = false
export function notifyNativeAppReady() {
  if (nativeReadyNotified || typeof window === 'undefined') return
  nativeReadyNotified = true
  const hasNativeSplash = typeof window.EchoClipNative?.onAppReady === 'function'
  try { window.EchoClipNative?.onAppReady?.() } catch {}
  const el = document.getElementById('ec-boot')
  if (!el) return
  if (hasNativeSplash) { el.remove(); return }
  const elapsed = Date.now() - (Number(window.__ecBootAt) || 0)
  const wait = Math.max(0, 950 - elapsed)
  window.setTimeout(() => {
    const node = document.getElementById('ec-boot')
    if (!node) return
    node.classList.add('is-leaving')
    window.setTimeout(() => node.remove(), 340)
  }, wait)
}

export function speakNative(text, rate = 0.92) {
  if (!text || typeof window === 'undefined' || !window.EchoClipNative?.speak) return false
  try {
    window.EchoClipNative.speak(String(text), Number(rate) || 0.92)
    return true
  } catch {
    return false
  }
}

export function initNativeShell() {
  if (typeof window === 'undefined') return
  if (isNativeApp()) {
    document.documentElement.classList.add('is-native-app')
  }
  window.__echoclipHandleBack = () => {
    const closeBtn = document.querySelector(
      '.dc-close, .deck-modal-overlay .deck-btn-cancel, .lib-modal-close, .login-modal-close, [data-native-back-close]'
    )
    if (closeBtn instanceof HTMLElement) {
      closeBtn.click()
      return true
    }
    const overlay = document.querySelector('.dc-overlay, .deck-modal-overlay, .lib-modal-overlay, .login-modal-overlay')
    if (overlay instanceof HTMLElement) {
      overlay.click()
      return true
    }
    return false
  }
}

const offlineListeners = new Set()

function ensureOfflineHook() {
  if (typeof window === 'undefined') return
  if (!window.__echoclipOfflineEvent) {
    window.__echoclipOfflineEvent = (evt) => {
      if (!evt || typeof evt !== 'object') return
      offlineListeners.forEach((fn) => {
        try { fn(evt) } catch {}
      })
    }
  }
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback
  try { return JSON.parse(raw) } catch { return fallback }
}

export function getOfflineCapabilities() {
  if (typeof window === 'undefined') return null
  try {
    if (typeof window.EchoClipNative?.getOfflineCapabilities !== 'function') return null
    return parseJsonSafe(window.EchoClipNative.getOfflineCapabilities(), null)
  } catch {
    return null
  }
}

export function supportsOfflineCache() {
  return Boolean(getOfflineCapabilities()?.supported)
}

export function supportsWebAssetCache() {
  return Boolean(getOfflineCapabilities()?.webAssetCache)
}

export function getOfflineEpisodeStatus(episode) {
  if (!supportsOfflineCache()) return { episode, status: 'none', progress: 0 }
  try {
    return parseJsonSafe(window.EchoClipNative.getOfflineStatus(Number(episode)), { episode, status: 'none', progress: 0 })
  } catch {
    return { episode, status: 'none', progress: 0 }
  }
}

export function getOfflineEpisodeData(episode) {
  if (!supportsOfflineCache()) return null
  try {
    if (typeof window.EchoClipNative?.getOfflineEpisodeData !== 'function') return null
    const raw = window.EchoClipNative.getOfflineEpisodeData(Number(episode))
    return raw ? parseJsonSafe(raw, null) : null
  } catch {
    return null
  }
}

export function saveOfflineEpisodeData(episode, episodeObj, coverUrl = '') {
  if (!supportsOfflineCache() || !episodeObj) return false
  try {
    if (typeof window.EchoClipNative?.saveOfflineEpisodeData !== 'function') return false
    return Boolean(window.EchoClipNative.saveOfflineEpisodeData(Number(episode), JSON.stringify(episodeObj), String(coverUrl || '')))
  } catch {
    return false
  }
}

export function listOfflineCache() {
  if (!supportsOfflineCache()) return { totalBytes: 0, cachedCount: 0, items: [] }
  try {
    return parseJsonSafe(window.EchoClipNative.listOfflineCache(), { totalBytes: 0, cachedCount: 0, items: [] })
  } catch {
    return { totalBytes: 0, cachedCount: 0, items: [] }
  }
}

export function startOfflineDownload({ episode, title, cover, videoUrl, duration, category, accent, level, episodeData }) {
  if (!supportsOfflineCache()) return { status: 'error', message: '当前环境不支持离线缓存' }
  ensureOfflineHook()
  try {
    const payload = JSON.stringify({
      episode: Number(episode),
      title: title || '',
      cover: cover || '',
      videoUrl: videoUrl || '',
      duration: duration || '',
      category: category || '',
      accent: accent || '',
      level: Number(level || 0),
      episodeData: episodeData ? (typeof episodeData === 'string' ? episodeData : JSON.stringify(episodeData)) : '',
    })
    return parseJsonSafe(window.EchoClipNative.downloadEpisode(payload), { status: 'error', message: '启动下载失败' })
  } catch {
    return { status: 'error', message: '启动下载失败' }
  }
}

export function getWebAssetCacheStats() {
  if (!supportsWebAssetCache()) return { fileCount: 0, totalBytes: 0, ready: false }
  try {
    return parseJsonSafe(window.EchoClipNative.getWebAssetCacheStats(), { fileCount: 0, totalBytes: 0, ready: false })
  } catch {
    return { fileCount: 0, totalBytes: 0, ready: false }
  }
}

export function clearWebAssetCache() {
  if (!supportsWebAssetCache()) return false
  try { return Boolean(window.EchoClipNative.clearWebAssetCache()) } catch { return false }
}

export function cancelOfflineDownload(episode) {
  if (!supportsOfflineCache()) return false
  try { return Boolean(window.EchoClipNative.cancelDownload(Number(episode))) } catch { return false }
}

export function deleteOfflineEpisode(episode) {
  if (!supportsOfflineCache()) return false
  try { return Boolean(window.EchoClipNative.deleteOfflineEpisode(Number(episode))) } catch { return false }
}

export function clearOfflineCache() {
  if (!supportsOfflineCache()) return false
  try { return Boolean(window.EchoClipNative.clearOfflineCache()) } catch { return false }
}

export function subscribeOfflineEvents(listener) {
  if (typeof listener !== 'function') return () => {}
  ensureOfflineHook()
  offlineListeners.add(listener)
  return () => { offlineListeners.delete(listener) }
}

export function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
