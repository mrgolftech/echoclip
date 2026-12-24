// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).

export function isNativeApp() {
  if (typeof window === 'undefined') return false
  return Boolean(window.EchoClipNative) || /EchoClipAndroid\//.test(navigator.userAgent || '')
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
  try {
    window.EchoClipNative?.onAppReady?.()
  } catch {}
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

export function supportsOfflineCache() {
  if (typeof window === 'undefined') return false
  try {
    if (typeof window.EchoClipNative?.getOfflineCapabilities !== 'function') return false
    const cap = parseJsonSafe(window.EchoClipNative.getOfflineCapabilities(), null)
    return Boolean(cap?.supported)
  } catch {
    return false
  }
}

export function getOfflineEpisodeStatus(episode) {
  if (!supportsOfflineCache()) return { episode, status: 'none', progress: 0 }
  try {
    return parseJsonSafe(window.EchoClipNative.getOfflineStatus(Number(episode)), { episode, status: 'none', progress: 0 })
  } catch {
    return { episode, status: 'none', progress: 0 }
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

export function startOfflineDownload({ episode, title, cover, videoUrl }) {
  if (!supportsOfflineCache()) return { status: 'error', message: '当前环境不支持离线缓存' }
  ensureOfflineHook()
  try {
    const payload = JSON.stringify({ episode: Number(episode), title: title || '', cover: cover || '', videoUrl: videoUrl || '' })
    return parseJsonSafe(window.EchoClipNative.downloadEpisode(payload), { status: 'error', message: '启动下载失败' })
  } catch {
    return { status: 'error', message: '启动下载失败' }
  }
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
