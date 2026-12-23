import api from '../services/api'
import { speakNative } from './native.js'

export const unwrap = (res, fb = []) => res?.data ?? res ?? fb
export const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function speakText(text, rate = 0.92) {
  if (!text) return
  if (speakNative(text, rate)) return
  if (!('speechSynthesis' in window)) return
  try {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'en-US'
    u.rate = rate
    window.speechSynthesis.speak(u)
  } catch {}
}

export function playWordAudio(word, audioRef, accent = 'us') {
  if (!word) return
  const fallback = () => speakText(word)
  try {
    if (audioRef?.current) { audioRef.current.pause(); audioRef.current.currentTime = 0 }
    const audio = new Audio(api.getDictAudioUrl(word, accent))
    if (audioRef) audioRef.current = audio
    audio.onerror = fallback
    audio.play().catch(fallback)
  } catch { fallback() }
}
