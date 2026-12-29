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
      const vm = {}
      v.vocab.forEach((vb, idx) => {
        const entry = { ...vb, _index: idx }
        const rawId = String(vb.id || '').trim()
        if (rawId) {
          const prefixed = rawId.startsWith('v:') ? rawId : 'v:' + rawId
          const bare = rawId.replace(/^v:/i, '')
          vm[prefixed] = entry
          vm[prefixed.toLowerCase()] = entry
          vm[bare] = entry
          vm[bare.toLowerCase()] = entry
        }
        const w = String(vb.word || '').trim().toLowerCase()
        if (w) {
          vm[w] = entry
          vm['v:' + w] = entry
          vm['v:' + w.replace(/\s+/g, '-')] = entry
        }
      })
      vcbMap[vid] = vm
      vcbMap[key] = vm
    }
  })))
  return { vMap, tMap, vcbMap }
}

export function findVocabEntry(vcbMaps, videoId, rawItemId) {
  const map = vcbMaps?.[videoId]
  if (!map || !rawItemId) return null
  const id = stripItemPrefix(rawItemId).trim()
  if (!id) return null
  const lower = id.toLowerCase()
  const bare = lower.replace(/^v:/, '')
  return (
    map[id] ||
    map[lower] ||
    map['v:' + bare] ||
    map['v:' + bare.replace(/\s+/g, '-')] ||
    map[bare] ||
    map[bare.replace(/-/g, ' ')] ||
    null
  )
}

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
