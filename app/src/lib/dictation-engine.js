const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'so', 'as', 'at', 'by', 'for', 'from', 'in', 'into',
  'of', 'on', 'onto', 'to', 'up', 'out', 'with', 'about', 'over', 'after', 'before', 'than',
  'i', 'me', 'my', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'it', 'its', 'we', 'us', 'our',
  'they', 'them', 'their', 'this', 'that', 'these', 'those', 'there', 'here',
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
  'have', 'has', 'had', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'not', 'no', 'yes', 'just', 'very', 'too', 'also', 'well', 'now', 'then',
])

const PREFS_KEY = 'echoclip_dictation_prefs'

export function readDictationPrefs() {
  const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 767
  const defaults = {
    inputMode: isNarrow ? 'chunks' : 'slots', // 'slots' | 'keywords' | 'chunks'
    promptMode: 'listen', // 'listen' | 'translate'
    soundOn: true,
    autoNextOnPass: true,
  }
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return defaults
    return {
      inputMode: ['slots', 'keywords', 'chunks'].includes(raw.inputMode) ? raw.inputMode : defaults.inputMode,
      promptMode: ['listen', 'translate'].includes(raw.promptMode) ? raw.promptMode : defaults.promptMode,
      soundOn: raw.soundOn === undefined ? true : Boolean(raw.soundOn),
      autoNextOnPass: raw.autoNextOnPass === undefined ? true : Boolean(raw.autoNextOnPass),
    }
  } catch {
    return defaults
  }
}

export function writeDictationPrefs(patch) {
  try {
    const next = { ...readDictationPrefs(), ...patch }
    localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {}
}

export function normalizeAnswer(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u0060]/g, "'")
    .replace(/['’-]/g, '')
    .replace(/[^a-z0-9\u00C0-\u024F]/g, '')
}

function splitWordToken(raw) {
  const text = String(raw || '').trim()
  const m = text.match(/^([^A-Za-z0-9\u00C0-\u024F]*)([A-Za-z0-9\u00C0-\u024F](?:[A-Za-z0-9\u00C0-\u024F'’-]*[A-Za-z0-9\u00C0-\u024F])?)([^A-Za-z0-9\u00C0-\u024F]*)$/)
  if (!m) return { leading: '', core: text, trailing: '', normalized: normalizeAnswer(text), isWord: false }
  const core = m[2]
  const normalized = normalizeAnswer(core)
  return { leading: m[1] || '', core, trailing: m[3] || '', normalized, isWord: Boolean(normalized) }
}

export function parseCueSlots(cue, vocabWords = null) {
  if (!cue) return []
  const rawWords = Array.isArray(cue.words) && cue.words.length > 0
    ? cue.words.map((w) => ({
      raw: String(w.word || w.text || '').trim(),
      start: Number.isFinite(Number(w.start)) ? Number(w.start) : null,
      end: Number.isFinite(Number(w.end)) ? Number(w.end) : null,
    })).filter((w) => w.raw)
    : String(cue.text || '').trim().split(/\s+/).filter(Boolean).map((raw) => ({ raw, start: null, end: null }))

  const vocabSet = vocabWords instanceof Set ? vocabWords : new Set()
  const slots = rawWords.map((item, idx) => {
    const parts = splitWordToken(item.raw)
    const lowerCore = parts.core.toLowerCase().replace(/[\u2018\u2019]/g, "'")
    const isVocab = vocabSet.has(lowerCore) || vocabSet.has(parts.normalized)
    const isKeyword = parts.isWord && (isVocab || (!STOP_WORDS.has(lowerCore) && parts.core.length >= 3))
    return {
      idx,
      raw: item.raw,
      leading: parts.leading,
      core: parts.core,
      trailing: parts.trailing,
      normalized: parts.normalized,
      isWord: parts.isWord,
      isVocab,
      isKeyword,
      start: item.start,
      end: item.end,
    }
  })

  // Ensure keywords mode always has at least 1-2 blanks and not too many (>6)
  const kwIndices = slots.filter((s) => s.isKeyword).map((s) => s.idx)
  if (kwIndices.length === 0) {
    slots.filter((s) => s.isWord).slice(0, 2).forEach((s) => { s.isKeyword = true })
  } else if (kwIndices.length > 6) {
    const keep = new Set(
      slots
        .filter((s) => s.isKeyword)
        .sort((a, b) => Number(b.isVocab) - Number(a.isVocab) || b.core.length - a.core.length)
        .slice(0, 6)
        .map((s) => s.idx)
    )
    slots.forEach((s) => { s.isKeyword = keep.has(s.idx) })
  }
  return slots
}

export function isWordMatch(input, slot) {
  if (!slot || !slot.isWord) return true
  const a = normalizeAnswer(input)
  if (!a) return false
  if (a === slot.normalized) return true
  return false
}

export function buildChunkChallenge(slots, transcript = [], currentCueIndex = 0) {
  const words = slots.filter((s) => s.raw)
  if (!words.length) return { targets: [], pool: [] }

  // Group into natural 1-2 word chunks (keep total chunks between 4 and 9 for pleasant mobile tapping)
  const rawChunks = []
  const targetMax = words.length > 10 ? 2 : 1
  let i = 0
  while (i < words.length) {
    const cur = words[i]
    const next = words[i + 1]
    const shouldPair = next && (
      (targetMax === 2 && rawChunks.length < 8)
      || (STOP_WORDS.has(cur.core.toLowerCase()) && words.length > 7)
    )
    if (shouldPair) {
      rawChunks.push({
        id: `c-${i}`,
        text: `${cur.raw} ${next.raw}`,
        start: cur.start,
        end: next.end ?? cur.end,
        coreWord: next.isWord ? next.core : cur.core,
      })
      i += 2
    } else {
      rawChunks.push({
        id: `c-${i}`,
        text: cur.raw,
        start: cur.start,
        end: cur.end,
        coreWord: cur.core,
      })
      i += 1
    }
  }

  // Pick 1-2 distractor chunks from neighbor cues if available
  const usedNorm = new Set(rawChunks.map((c) => normalizeAnswer(c.text)))
  const distractors = []
  if (rawChunks.length >= 3 && Array.isArray(transcript) && transcript.length > 1) {
    const offsets = [1, -1, 2, -2]
    for (const off of offsets) {
      if (distractors.length >= 2) break
      const neighbor = transcript[currentCueIndex + off]
      if (!neighbor?.text) continue
      const tokens = String(neighbor.text).trim().split(/\s+/).filter((t) => normalizeAnswer(t).length >= 3)
      const pick = tokens.find((t) => !STOP_WORDS.has(t.toLowerCase().replace(/[^a-z']/g, '')) && !usedNorm.has(normalizeAnswer(t)))
      if (pick) {
        const cleaned = pick.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
        if (cleaned && !usedNorm.has(normalizeAnswer(cleaned))) {
          usedNorm.add(normalizeAnswer(cleaned))
          distractors.push({ id: `d-${distractors.length}`, text: cleaned, distractor: true })
        }
      }
    }
  }

  // Deterministic-feeling shuffle seeded by cue text length + index
  const pool = [...rawChunks, ...distractors]
  let seed = (currentCueIndex + 1) * 9301 + words.length * 49297
  for (let idx = pool.length - 1; idx > 0; idx--) {
    seed = (seed * 16807) % 2147483647
    const j = seed % (idx + 1)
    ;[pool[idx], pool[j]] = [pool[j], pool[idx]]
  }
  return { targets: rawChunks, pool }
}

let audioCtx = null
export function playFeedbackTone(kind, enabled = true) {
  if (!enabled || typeof window === 'undefined') return
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return
  try {
    if (!audioCtx) audioCtx = new Ctx()
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
    const now = audioCtx.currentTime
    const playNote = (freq, offset, dur, gainPeak, type = 'sine') => {
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, now + offset)
      gain.gain.setValueAtTime(0.0001, now + offset)
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + offset + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur)
      osc.connect(gain)
      gain.connect(audioCtx.destination)
      osc.start(now + offset)
      osc.stop(now + offset + dur + 0.02)
    }
    if (kind === 'word') {
      playNote(784, 0, 0.075, 0.045)
    } else if (kind === 'wrong') {
      playNote(210, 0, 0.13, 0.055, 'triangle')
    } else if (kind === 'pass') {
      playNote(523.25, 0, 0.11, 0.05)
      playNote(659.25, 0.07, 0.12, 0.05)
      playNote(783.99, 0.14, 0.18, 0.055)
    }
  } catch {}
}
