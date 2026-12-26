export const STUDY_MODES = [
  { id: 'dual', label: '双语' }, { id: 'en', label: '纯英' }, { id: 'cn', label: '纯中' },
  { id: 'intensive', label: '精讲' }, { id: 'shadowing', label: '跟读' }, { id: 'dictation', label: '听写' }, { id: 'cloze', label: '填空' }, { id: 'vocab', label: '词表' },
]
export const MOBILE_MODE_MAP = [
  { id: 'intensive', label: '精讲' }, { id: 'shadowing', label: '跟读' }, { id: 'dictation', label: '听写' }, { id: 'vocab', label: '词表' },
]
export const MOBILE_PRIMARY_MODES = [
  { id: 'cn', label: '纯中' }, { id: 'cloze', label: '填空' }, { id: 'dual', label: '双语' }, { id: 'en', label: '纯英' },
]
export const SUBTITLE_MODE_MAP = [
  { id: 'dual', label: '双语' }, { id: 'en', label: '纯英' }, { id: 'cn', label: '纯中' }, { id: 'cloze', label: '填空' },
]
export const SPEED_MENU_RATES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.25, 1.5, 1.75, 2]
export const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75]
export const PLAYER_STORAGE_KEYS = {
  studyMode: 'studyMode', playbackRate: 'bbEnglish_playbackRate',
  lastVisitedVideo: 'lastVisitedVideo', lastSentencePrefix: 'lastSentence_',
  playerPrefs: 'echoclip_player_prefs',
}

export const PLAYER_PREFS_DEFAULTS = {
  videoHidden: false,
  videoLoop: false,
  autoNext: true,
  singleLoop: false,
  pauseAtEnd: false,
  showVocabMeanings: true,
  subtitleFontSize: 16,
  showTranscript: true,
}

export function readPlayerPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAYER_STORAGE_KEYS.playerPrefs) || 'null')
    if (!raw || typeof raw !== 'object') return { ...PLAYER_PREFS_DEFAULTS }
    const fontSize = Number(raw.subtitleFontSize)
    const videoLoop = Boolean(raw.videoLoop)
    const singleLoop = Boolean(raw.singleLoop)
    return {
      videoHidden: Boolean(raw.videoHidden),
      videoLoop,
      autoNext: videoLoop ? false : (raw.autoNext === undefined ? PLAYER_PREFS_DEFAULTS.autoNext : Boolean(raw.autoNext)),
      singleLoop,
      pauseAtEnd: singleLoop ? false : Boolean(raw.pauseAtEnd),
      showVocabMeanings: raw.showVocabMeanings === undefined ? PLAYER_PREFS_DEFAULTS.showVocabMeanings : Boolean(raw.showVocabMeanings),
      subtitleFontSize: Number.isFinite(fontSize) ? Math.min(22, Math.max(12, Math.round(fontSize))) : PLAYER_PREFS_DEFAULTS.subtitleFontSize,
      showTranscript: raw.showTranscript === undefined ? PLAYER_PREFS_DEFAULTS.showTranscript : Boolean(raw.showTranscript),
    }
  } catch {
    return { ...PLAYER_PREFS_DEFAULTS }
  }
}

export function writePlayerPrefs(prefs) {
  try {
    const next = { ...readPlayerPrefs(), ...prefs }
    localStorage.setItem(PLAYER_STORAGE_KEYS.playerPrefs, JSON.stringify(next))
  } catch {}
}

export function findActiveCueIndex(transcript, t, hintIndex = -1) {
  const n = transcript?.length || 0
  if (!n) return -1
  if (hintIndex >= 0 && hintIndex < n) {
    const cur = transcript[hintIndex]
    if (t >= cur.start && t < cur.end) return hintIndex
    const nextIdx = hintIndex + 1
    if (nextIdx < n) {
      const nxt = transcript[nextIdx]
      if (t >= cur.end && t < nxt.start) return hintIndex
      if (t >= nxt.start && t < nxt.end) return nextIdx
    } else if (t >= cur.start) return hintIndex
  }
  let lo = 0, hi = n - 1, ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const cue = transcript[mid]
    if (t >= cue.start && t < cue.end) return mid
    if (t < cue.start) hi = mid - 1
    else { ans = mid; lo = mid + 1 }
  }
  return ans
}

export const nextPlaybackRate = (cur) => PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(cur) + 1) % PLAYBACK_RATES.length]
export const adjacentCueIndex = (cur, dir, count) => count <= 0 ? -1 : Math.min(Math.max(cur + dir, 0), count - 1)

export function resolveLoopTarget({ currentTime, cue, singleLoop = false, abRange = null }) {
  if (Array.isArray(abRange) && abRange.length === 2) {
    const [s, e] = abRange
    if (Number.isFinite(s) && Number.isFinite(e) && e > s && (currentTime < s || currentTime >= e)) return s
  }
  return singleLoop && cue && currentTime >= cue.end ? cue.start : null
}

export const shouldPauseAtCueEnd = ({ previousTime, currentTime, cueEnd }) =>
  Number.isFinite(cueEnd) && previousTime < cueEnd && currentTime >= cueEnd

export const clozeSentence = (s) => !s ? '' : s.split(/\s+/).map((tok, i) => i % 2 === 1 ? tok.replace(/[A-Za-zÀ-ž']+/g, '____') : tok).join(' ')

export function formatPlaybackTime(sec) {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
