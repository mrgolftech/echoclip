import { isNativeApp } from './native.js'

const PWA_EVENT = 'echoclip-pwa-change'
let deferredPrompt = null, installedFlag = false, initialized = false

export const isStandaloneMode = () => typeof window !== 'undefined' && (isNativeApp() || window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true || installedFlag)
export function detectPwaPlatform() {
  if (typeof navigator === 'undefined') return 'desktop'
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios'
  return /Android/i.test(ua) ? 'android' : 'desktop'
}
export const getPwaState = () => {
  const nativeApp = isNativeApp()
  const standalone = isStandaloneMode()
  return { nativeApp, standalone, canPrompt: Boolean(deferredPrompt) && !standalone, platform: detectPwaPlatform(), isSecureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true }
}
const emit = () => typeof window !== 'undefined' && window.dispatchEvent(new CustomEvent(PWA_EVENT, { detail: getPwaState() }))

export function initPwaInstallCapture() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; emit() })
  window.addEventListener('appinstalled', () => { deferredPrompt = null; installedFlag = true; emit() })
  window.matchMedia?.('(display-mode: standalone)')?.addEventListener?.('change', emit)
}
export function subscribePwaState(fn) {
  initPwaInstallCapture()
  const h = () => fn(getPwaState())
  window.addEventListener(PWA_EVENT, h)
  return () => window.removeEventListener(PWA_EVENT, h)
}
export async function promptPwaInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' }
  const p = deferredPrompt; deferredPrompt = null; emit()
  await p.prompt()
  const choice = await p.userChoice
  if (choice?.outcome === 'accepted') installedFlag = true
  emit()
  return choice || { outcome: 'dismissed' }
}
