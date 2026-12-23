export const STUDY_MODES = [
  { id: 'dual', label: '双语' }, { id: 'en', label: '纯英' }, { id: 'cn', label: '纯中' },
  { id: 'intensive', label: '精讲' }, { id: 'dictation', label: '听写' }, { id: 'cloze', label: '填空' }, { id: 'vocab', label: '词表' },
]
export const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75]
export const PLAYER_STORAGE_KEYS = {
  studyMode: 'studyMode', playbackRate: 'bbEnglish_playbackRate',
  lastVisitedVideo: 'lastVisitedVideo', lastSentencePrefix: 'lastSentence_',
}

export function findActiveCueIndex(transcript, t) {
  const n = transcript?.length || 0
  if (!n) return -1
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
