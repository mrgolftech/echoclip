import api from '../services/api'
import { speakNative } from './native.js'

export const unwrap = (res, fb = []) => res?.data ?? res ?? fb
export const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const stripItemPrefix = (id) => String(id || '').replace(/^\d+:?/, '')

export async function loadVideoLookupMaps(videoIds) {
  const uniqueIds = [...new Set((videoIds || []).filter(Boolean))]
  const vMap = {}, tMap = {}, vcbMap = {}
  if (!uniqueIds.length) return { vMap, tMap, vcbMap }
  await Promise.allSettled(uniqueIds.map((vid) => api.getVideoById(vid).then((res) => {
    const v = unwrap(res, null)
    if (!v) return
    const key = v.id ?? vid
    vMap[vid] = v
    vMap[key] = v
    if (v.transcript) {
      const tm = Object.fromEntries(v.transcript.map((s, idx) => [(s.id || '').startsWith('s:') ? s.id : 's:' + (s.id || ''), { ...s, _index: idx }]))
      tMap[vid] = tm
      tMap[key] = tm
    }
    if (v.vocab) {
      const vm = Object.fromEntries(v.vocab.map((vb, idx) => [(vb.id || '').startsWith('v:') ? vb.id : 'v:' + (vb.id || ''), { ...vb, _index: idx }]))
      vcbMap[vid] = vm
      vcbMap[key] = vm
    }
  })))
  return { vMap, tMap, vcbMap }
}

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
