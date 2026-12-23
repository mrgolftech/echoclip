// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).

export function isNativeApp() {
  if (typeof window === 'undefined') return false
  return Boolean(window.EchoClipNative) || /EchoClipAndroid\//.test(navigator.userAgent || '')
}

export function syncNativeTheme(isDark) {
  try {
    window.EchoClipNative?.setTheme?.(Boolean(isDark))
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
