import { syncNativeTheme } from './native.js'

export const THEME_STORAGE_KEY = 'bbEnglish_theme'
const THEME_EVENT = 'echoclip-theme-change'
const norm = (m) => (m === 'dark' || m === 'light' || m === 'system' ? m : 'system')

export const getStoredTheme = () => norm(localStorage.getItem(THEME_STORAGE_KEY))
export const resolveIsDark = (mode = getStoredTheme()) => mode === 'dark' ? true : mode === 'light' ? false : window.matchMedia('(prefers-color-scheme: dark)').matches
export function applyTheme(mode = getStoredTheme(), { persist = true } = {}) {
  const n = norm(mode)
  if (persist) localStorage.setItem(THEME_STORAGE_KEY, n)
  const isDark = resolveIsDark(n)
  document.documentElement.classList.toggle('dark', isDark)
  syncNativeTheme(isDark, n)
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { mode: n, isDark } }))
  return { mode: n, isDark }
}
export const toggleThemeMode = () => applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')
export function subscribeThemeChange(fn) {
  const notify = () => fn({ mode: getStoredTheme(), isDark: document.documentElement.classList.contains('dark') })
  const onStorage = (e) => { if (e.key === THEME_STORAGE_KEY) applyTheme(getStoredTheme(), { persist: false }) }
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const onMedia = () => { if (getStoredTheme() === 'system') applyTheme('system', { persist: false }) }
  window.addEventListener(THEME_EVENT, notify); window.addEventListener('storage', onStorage); media.addEventListener?.('change', onMedia)
  return () => { window.removeEventListener(THEME_EVENT, notify); window.removeEventListener('storage', onStorage); media.removeEventListener?.('change', onMedia) }
}
