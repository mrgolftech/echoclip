import api from '../services/api'
import { speakNative } from './native.js'

export const unwrap = (res, fb = []) => res?.data ?? res ?? fb
export const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const stripItemPrefix = (id) => String(id || '').replace(/^\d+:?/, '')

export async function enrichVocabItemsWithDict(items) {
  if (!Array.isArray(items) || !items.length) return items
  const missingWords = [...new Set(items.filter((it) => it?.word && !it.meaning).map((it) => String(it.word).trim()).filter(Boolean))]
  if (!missingWords.length) return items
  try {
    const res = await api.lookupWords(missingWords.slice(0, 200), false)
    const list = unwrap(res, [])
    if (!Array.isArray(list) || !list.length) return items
    const dictMap = new Map()
    for (const d of list) {
      if (!d || d.error || !d.word) continue
      dictMap.set(String(d.word).trim().toLowerCase(), d)
    }
    return items.map((it) => {
      if (!it?.word || it.meaning) return it
      const d = dictMap.get(String(it.word).trim().toLowerCase())
      if (!d) return it
      const meaning = d.translation || d.definition || ''
      const phonetic = it.phonetic || d.phonetic_us || d.phonetic_uk || ''
      const examples = Array.isArray(it.examples) && it.examples.length
        ? it.examples
        : (d.example_en ? [{ en: d.example_en, cn: d.example_zh || '' }] : [])
      return { ...it, meaning, phonetic, type: it.type || d.pos || '', examples }
    })
  } catch {
    return items
  }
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

let wordAudioSeq = 0

export function playWordAudio(word, audioRef, accent = 'us') {
  if (!word) return
  const seq = ++wordAudioSeq
  const fallback = () => { if (seq === wordAudioSeq) speakText(word) }
  try {
    if (audioRef?.current) { audioRef.current.pause(); audioRef.current.currentTime = 0 }
    api.fetchDictAudioBlobUrl(word, accent)
      .then((blobUrl) => {
        if (seq !== wordAudioSeq) return
        const audio = new Audio(blobUrl)
        if (audioRef) audioRef.current = audio
        audio.onerror = fallback
        audio.play().catch(fallback)
      })
      .catch(fallback)
  } catch { fallback() }
}
