import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import {
  PLAYER_STORAGE_KEYS,
  STUDY_MODES,
  adjacentCueIndex,
  findActiveCueIndex,
  formatPlaybackTime,
  readPlayerPrefs,
  resolveLoopTarget,
  shouldPauseAtCueEnd,
  writePlayerPrefs,
} from '../lib/episode-player.js'
import { Icon } from '../components/Icons.jsx'
import {
  addDemoNotebookItem,
  createDemoNotebook,
  getDemoFavorites,
  getDemoNotebooks,
  getDemoProgress,
  setDemoFavorite,
  setDemoProgress,
} from '../lib/demo-storage.js'
import { recordingStore } from '../lib/recording-store.js'
import { applyTheme, getStoredTheme, subscribeThemeChange } from '../lib/theme.js'
import { playWordAudio as playDictAudio, unwrap } from '../lib/media-utils.js'
import {
  cancelOfflineDownload,
  deleteOfflineEpisode,
  formatBytes,
  getOfflineEpisodeStatus,
  startOfflineDownload,
  subscribeOfflineEvents,
  supportsOfflineCache,
} from '../lib/native.js'
import DictCardModal from '../components/DictCardModal'
import './Episode.css'

const MOBILE_MODE_MAP = [
  { id: 'intensive', label: '精讲' },
  { id: 'en', label: '跟读' },
  { id: 'dictation', label: '听写' },
  { id: 'vocab', label: '词表' },
]
const MOBILE_PRIMARY_MODES = [
  { id: 'cn', label: '纯中' },
  { id: 'cloze', label: '填空' },
  { id: 'dual', label: '双语' },
  { id: 'en', label: '纯英' },
]
const SUBTITLE_MODE_MAP = [
  { id: 'dual', label: '双语' },
  { id: 'en', label: '纯英' },
  { id: 'cn', label: '纯中' },
  { id: 'cloze', label: '填空' },
]
const PLAYBACK_RATES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.25, 1.5, 1.75, 2]
const HUES = ['purple', 'orange', 'blue', 'green']

const transcriptOf = (video) => (Array.isArray(video?.transcript) ? video.transcript : [])
const playableMediaUrlOf = (video) => video?.video_url || video?.audio_url || ''
const unwrapList = (res) => { const d = unwrap(res); return Array.isArray(d) ? d : [] }
const unwrapNotebookList = (res) => {
  const d = unwrap(res)
  const list = Array.isArray(d) ? d : d?.notebooks
  return Array.isArray(list) ? list.map((n) => ({ ...n, sentenceCount: n.sentenceCount ?? n.sentence_count ?? 0, vocabCount: n.vocabCount ?? n.vocab_count ?? 0 })) : []
}
const readStoredStudyMode = () => {
  const s = localStorage.getItem(PLAYER_STORAGE_KEYS.studyMode)
  return STUDY_MODES.some(({ id }) => id === s) ? s : 'dual'
}
const readStoredPlaybackRate = () => {
  const n = Number(localStorage.getItem(PLAYER_STORAGE_KEYS.playbackRate))
  return Number.isFinite(n) && n > 0 ? n : 1
}

function SvgIcon({ path, size = 20, viewBox = '0 0 24 24', strokeWidth = 2, fill = 'none', stroke = 'currentColor' }) {
  return <svg width={size} height={size} viewBox={viewBox} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
}

const SVG_PATHS = {
  speed: <path d="M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z" />,
  fullscreen: <path d="M7 14H5v5h5v-2H7v-3Zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />,
  ab: <path d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />,
  loop: <path fillRule="evenodd" d="M4 2a1 1 0 0 1 1 1v2.101a7.002 7.002 0 0 1 11.601 2.566 1 1 0 1 1-1.885.666A5.002 5.002 0 0 0 5.999 7H9a1 1 0 0 1 0 2H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm.008 9.057a1 1 0 0 1 1.276.61A5.002 5.002 0 0 0 14.001 13H11a1 1 0 1 1 0-2h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0v-2.101a7.002 7.002 0 0 1-11.601-2.566 1 1 0 0 1 .61-1.276z" clipRule="evenodd" />,
  play: <path d="M8 5v14l11-7z" />,
  pause: <><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></>,
  skipBack: <path d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />,
  skipForward: <path d="M13 5l7 7-7 7M5 5l7 7-7 7" />,
  download: <path d="M4 16v1a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1m-4-4-4 4m0 0-4-4m4 4V4" />,
  refresh: <><path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5" /><path d="M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5" /></>,
  pauseEnd: <><rect x="5" y="4" width="4" height="16" rx="1" /><rect x="13" y="4" width="4" height="16" rx="1" /><circle cx="20" cy="6" r="3" /></>,
  checkCircle: <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></>,
  chevLeft: <path d="M15 19l-7-7 7-7" />,
  chevRight: <path d="M9 5l7 7-7 7" />,
}

export default function Episode({ demoMode = false, demoEpisode = 147 }) {
  const { episode } = useParams()
  const [searchParams] = useSearchParams()
  const resolvedEpisode = demoMode ? demoEpisode : episode
  const navigate = useNavigate()

  const [video, setVideo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [studyMode, setStudyMode] = useState(readStoredStudyMode)
  const [shadowingMode, setShadowingMode] = useState(false)
  const [currentCueIndex, setCurrentCueIndex] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(readStoredPlaybackRate)
  const initialPrefs = useMemo(() => readPlayerPrefs(), [])
  const [videoHidden, setVideoHidden] = useState(initialPrefs.videoHidden)
  const [videoLoop, setVideoLoop] = useState(initialPrefs.videoLoop)
  const [autoNext, setAutoNext] = useState(initialPrefs.autoNext)
  const [singleLoop, setSingleLoop] = useState(initialPrefs.singleLoop)
  const [pauseAtEnd, setPauseAtEnd] = useState(initialPrefs.pauseAtEnd)
  const [showVocabMeanings, setShowVocabMeanings] = useState(initialPrefs.showVocabMeanings)
  const [abPoints, setAbPoints] = useState([])
  const abRangeRef = useRef(null)
  const lastSubtitleModeRef = useRef(MOBILE_PRIMARY_MODES.some((m) => m.id === studyMode) ? studyMode : 'dual')
  const [selectedVocabIndex, setSelectedVocabIndex] = useState(null)
  const [vocabDetail, setVocabDetail] = useState(null)
  const [dictModal, setDictModal] = useState({ open: false, term: '', data: null, loading: false, error: '' })
  const [showSettings, setShowSettings] = useState(false)
  const [showDownloadOptions, setShowDownloadOptions] = useState(false)
  const [subtitleFontSize, setSubtitleFontSize] = useState(initialPrefs.subtitleFontSize)
  const [showTranscript, setShowTranscript] = useState(initialPrefs.showTranscript)
  const [showNoteSheet, setShowNoteSheet] = useState(false)
  const [noteTargetIndex, setNoteTargetIndex] = useState(null)
  const [noteContent, setNoteContent] = useState('')
  const [notes, setNotes] = useState({})
  const [noteSaving, setNoteSaving] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showSpeedMenu, setShowSpeedMenu] = useState(false)
  const [sentenceFavoriteIds, setSentenceFavoriteIds] = useState({})
  const [vocabFavoriteIds, setVocabFavoriteIds] = useState({})
  const [isVideoFavorite, setIsVideoFavorite] = useState(false)
  const [videoFavoriteId, setVideoFavoriteId] = useState(null)
  const [isVideoStudied, setIsVideoStudied] = useState(false)
  const [videoProgressPending, setVideoProgressPending] = useState(false)
  const [isInNotebook, setIsInNotebook] = useState(false)
  const [showNotebookModal, setShowNotebookModal] = useState(false)
  const [notebookTarget, setNotebookTarget] = useState(null)
  const [notebooks, setNotebooks] = useState([])
  const [notebooksLoading, setNotebooksLoading] = useState(false)
  const [notebookName, setNotebookName] = useState('')
  const [notebookCreating, setNotebookCreating] = useState(false)
  const [notebookAddingId, setNotebookAddingId] = useState(null)
  const [notebookMessage, setNotebookMessage] = useState(null)
  const [recordingIndex, setRecordingIndex] = useState(null)
  const [recordedIndices, setRecordedIndices] = useState(() => new Set())
  const [playingRecordingIndex, setPlayingRecordingIndex] = useState(null)
  const [actionMessage, setActionMessage] = useState('')
  const [dictationText, setDictationText] = useState('')
  const [dictationFeedback, setDictationFeedback] = useState(null)
  const [dictatedIndices, setDictatedIndices] = useState(() => new Set())
  const [showDictationInitials, setShowDictationInitials] = useState(false)
  const [showDictationChinese, setShowDictationChinese] = useState(false)
  const [themeMode, setThemeMode] = useState(getStoredTheme)
  const [mobilePlayerSize, setMobilePlayerSize] = useState({ width: null, height: null })
  const [controlsVisible, setControlsVisible] = useState(true)
  const offlineSupported = useMemo(() => supportsOfflineCache(), [])
  const [offlineStatus, setOfflineStatus] = useState({ status: 'none', progress: 0 })
  const [preferLocalMediaUrl, setPreferLocalMediaUrl] = useState('')

  const mediaRef = useRef(null)
  const hideControlsTimerRef = useRef(null)
  const manualHideAtRef = useRef(0)
  const wordAudioRef = useRef(null)
  const playerContainerRef = useRef(null)
  const transcriptItemRefs = useRef(new Map())
  const previousTimeRef = useRef(0)
  const pendingRestoreRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const recordingBlobsRef = useRef({})
  const recordingAudioRef = useRef(null)
  const recordingObjectUrlRef = useRef(null)

  const transcript = useMemo(() => transcriptOf(video), [video])
  const currentCue = transcript[currentCueIndex] || null
  const noteCue = noteTargetIndex === null ? null : transcript[noteTargetIndex] || null
  const isFavorite = Boolean(sentenceFavoriteIds[String(currentCue?.id ?? currentCueIndex)])
  const abRange = abPoints.length === 2 ? abPoints : null
  abRangeRef.current = abRange

  // Precompute cue tokens, phrase highlights, and top-badge vocab once per video
  const parsedCues = useMemo(() => {
    const vocab = video?.vocab || []
    const vocabMatchers = vocab
      .map((item, idx) => ({
        item,
        raw: String(item.word || '').trim(),
        lower: String(item.word || '').trim().toLowerCase(),
        parts: String(item.word || '').trim().toLowerCase().split(/\s+/).filter(Boolean),
        hue: HUES[idx % 4],
      }))
      .filter((v) => v.parts.length > 0)
      .sort((a, b) => b.parts.length - a.parts.length || b.raw.length - a.raw.length)

    return transcript.map((cue) => {
      const rawWords = String(cue.text || '').trim().split(/\s+/).filter(Boolean)
      const timed = Array.isArray(cue.words) ? cue.words : []
      const tokens = (rawWords.length ? rawWords : timed.map((w) => String(w.word || ''))).map((text, i) => {
        const clean = text.replace(/^[^A-Za-z0-9À-ž']+|[^A-Za-z0-9À-ž']+$/g, '')
        const t = timed[i]
        return { text, clean, lower: clean.toLowerCase(), start: Number(t?.start), end: Number(t?.end), hue: '', term: clean }
      })
      for (const v of vocabMatchers) {
        const plen = v.parts.length
        for (let i = 0; i <= tokens.length - plen; i++) {
          let ok = true
          for (let o = 0; o < plen; o++) { if (tokens[i + o].lower !== v.parts[o]) { ok = false; break } }
          if (ok) {
            for (let k = i; k < i + plen; k++) {
              if (!tokens[k].hue) tokens[k].hue = v.hue
              if (tokens[k].term === tokens[k].clean) tokens[k].term = v.raw
            }
          }
        }
      }
      const cueLower = String(cue.text || '').toLowerCase()
      const badgeVocab = vocabMatchers.filter((v) => cueLower.includes(v.lower)).slice(0, 3).map((v) => v.item)
      return { tokens, badgeVocab }
    })
  }, [transcript, video?.vocab])

  useEffect(() => subscribeThemeChange(({ mode }) => setThemeMode(mode)), [])

  const stopRecordingPlayback = useCallback(() => {
    if (recordingAudioRef.current) { recordingAudioRef.current.pause(); recordingAudioRef.current.currentTime = 0; recordingAudioRef.current = null }
    if (recordingObjectUrlRef.current) { URL.revokeObjectURL(recordingObjectUrlRef.current); recordingObjectUrlRef.current = null }
    setPlayingRecordingIndex(null)
  }, [])

  useEffect(() => {
    const update = () => {
      const w = document.querySelector('.episode-player-col')?.clientWidth || document.documentElement.clientWidth
      if (w) setMobilePlayerSize({ width: w, height: (w * 9) / 16 + 42 })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [video])

  const setTranscriptItemRef = useCallback((i, node) => {
    if (node) transcriptItemRefs.current.set(i, node)
    else transcriptItemRefs.current.delete(i)
  }, [])

  useEffect(() => {
    if (!showTranscript || studyMode === 'dictation' || studyMode === 'vocab') return undefined
    const frame = window.requestAnimationFrame(() => {
      const item = transcriptItemRefs.current.get(currentCueIndex)
      if (!item) return
      const isMobile = window.matchMedia?.('(max-width: 767px)').matches
      item.scrollIntoView?.({ behavior: isMobile ? 'auto' : 'smooth', block: 'center', inline: 'nearest' })
      if (isMobile) {
        const safeTop = (document.querySelector('.mobile-sticky-player')?.getBoundingClientRect().bottom || 0) + 8
        const itemTop = item.getBoundingClientRect().top
        if (itemTop < safeTop) window.scrollBy({ top: itemTop - safeTop, behavior: 'smooth' })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [currentCueIndex, showTranscript, studyMode])

  const cancelPendingRestore = useCallback(() => {
    pendingRestoreRef.current = null
  }, [])

  const applyPendingSeek = useCallback((media) => {
    const pending = pendingRestoreRef.current
    if (!media || !pending || media.readyState < 1) return false
    const reqTime = Number(pending.time)
    if (!Number.isFinite(reqTime) || reqTime < 0) {
      pendingRestoreRef.current = null
      return false
    }
    const maxT = Number.isFinite(media.duration) && media.duration > 0 ? Math.max(media.duration - 0.05, 0) : reqTime
    const target = Math.min(Math.max(reqTime, 0), maxT)
    if (Math.abs(media.currentTime - target) < 0.05) {
      pendingRestoreRef.current = null
      previousTimeRef.current = media.currentTime
      setCurrentTime(media.currentTime)
      setCurrentCueIndex(pending.index)
      return true
    }
    try {
      media.currentTime = target
      previousTimeRef.current = target
      setCurrentTime(target)
      setCurrentCueIndex(pending.index)
      return true
    } catch {
      return false
    }
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true); setVideo(null); cancelPendingRestore()
    setCurrentCueIndex(0); setCurrentTime(0); setDuration(0); setIsPlaying(false); abRangeRef.current = null; setAbPoints([])
    setSentenceFavoriteIds({}); setIsVideoFavorite(false); setVideoFavoriteId(null); setIsVideoStudied(false)
    setIsInNotebook(false); setShowNotebookModal(false); setNotebookTarget(null); setNotebookMessage(null)
    setNotebookName(''); setRecordingIndex(null); previousTimeRef.current = 0
    api.getVideoByEpisode(resolvedEpisode)
      .then((r) => { if (active && r?.success && r.data) setVideo(r.data) })
      .catch((err) => console.error('Failed to load video:', err))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [cancelPendingRestore, resolvedEpisode])

  useEffect(() => {
    localStorage.setItem(PLAYER_STORAGE_KEYS.studyMode, studyMode)
    if (MOBILE_PRIMARY_MODES.some((m) => m.id === studyMode)) lastSubtitleModeRef.current = studyMode
  }, [studyMode])

  useEffect(() => {
    writePlayerPrefs({ videoHidden, videoLoop, autoNext, singleLoop, pauseAtEnd, showVocabMeanings, subtitleFontSize, showTranscript })
  }, [autoNext, pauseAtEnd, showTranscript, showVocabMeanings, singleLoop, subtitleFontSize, videoHidden, videoLoop])

  useEffect(() => {
    if (!video?.id) return
    localStorage.setItem(PLAYER_STORAGE_KEYS.lastVisitedVideo, JSON.stringify({ video_id: video.id, episode: video.episode, title: video.title }))
    const mode = searchParams.get('mode')
    const itemType = searchParams.get('type')
    const rawIdx = searchParams.get('index')
    const idx = rawIdx !== null && rawIdx !== '' ? Number.parseInt(rawIdx, 10) : Number.NaN
    const hasExplicitMode = STUDY_MODES.some(({ id }) => id === mode)
    if (hasExplicitMode) setStudyMode(mode)

    if (itemType === 'vocab' && Number.isInteger(idx) && idx >= 0 && idx < (video.vocab?.length || 0)) {
      cancelPendingRestore()
      setStudyMode('vocab')
      setSelectedVocabIndex(idx)
      setVocabDetail(video.vocab[idx])
      return
    }

    if (itemType === 'sentence' && Number.isInteger(idx) && idx >= 0 && idx < transcript.length) {
      if (!hasExplicitMode) {
        setStudyMode((cur) => (cur === 'vocab' ? (lastSubtitleModeRef.current || 'dual') : cur))
      }
      setShowTranscript(true)
      const targetTime = Number(transcript[idx]?.start) || 0
      pendingRestoreRef.current = { videoId: String(video.id), index: idx, time: targetTime, explicit: true }
      previousTimeRef.current = targetTime
      setCurrentCueIndex(idx)
      setCurrentTime(targetTime)
      applyPendingSeek(mediaRef.current)
      return
    }

    const storedIdx = Number.parseInt(localStorage.getItem(PLAYER_STORAGE_KEYS.lastSentencePrefix + video.id) || '', 10)
    if (storedIdx > 0 && storedIdx < transcript.length) {
      const targetTime = Number(transcript[storedIdx]?.start) || 0
      pendingRestoreRef.current = { videoId: String(video.id), index: storedIdx, time: targetTime, explicit: false }
      previousTimeRef.current = targetTime
      setCurrentCueIndex(storedIdx)
      setCurrentTime(targetTime)
      applyPendingSeek(mediaRef.current)
    } else {
      pendingRestoreRef.current = null
    }
  }, [applyPendingSeek, cancelPendingRestore, searchParams, transcript, video])

  useEffect(() => {
    if (!video?.id) return undefined
    let cancelled = false
    if (demoMode) {
      const favs = getDemoFavorites()
      setSentenceFavoriteIds(Object.fromEntries(favs.sentences.filter((i) => String(i.videoId) === String(video.id)).map((i) => [String(i.itemId), true])))
      setVocabFavoriteIds(Object.fromEntries(favs.vocabs.filter((i) => String(i.videoId) === String(video.id)).map((i) => [String(i.itemId), true])))
      setIsVideoFavorite(favs.videos.some((id) => String(id) === String(video.id)))
      setVideoFavoriteId(null); setIsVideoStudied(getDemoProgress().includes(String(video.id)))
      return undefined
    }
    Promise.allSettled([api.getFavorites(), api.getProgress()]).then(([fRes, pRes]) => {
      if (cancelled) return
      const favs = fRes.status === 'fulfilled' ? unwrapList(fRes.value) : []
      const prog = pRes.status === 'fulfilled' ? unwrapList(pRes.value) : []
      const vid = String(video.id)
      const vFav = favs.find((i) => String(i.video_id) === vid && (i.item_type === undefined || i.item_type === 'video'))
      setSentenceFavoriteIds(Object.fromEntries(favs.filter((i) => String(i.video_id) === vid && i.item_type === 'sentence').map((i) => [String(i.item_id), i.id])))
      setVocabFavoriteIds(Object.fromEntries(favs.filter((i) => String(i.video_id) === vid && i.item_type === 'vocab').map((i) => [String(i.item_id), i.id])))
      setIsVideoFavorite(Boolean(vFav)); setVideoFavoriteId(vFav?.id ?? null)
      setIsVideoStudied(Boolean(prog.find((i) => String(i.video_id) === vid && Number(i.completed) === 1)))
    })
    return () => { cancelled = true }
  }, [demoMode, video?.id])

  useEffect(() => {
    if (demoMode || !video?.id) return undefined
    const timer = window.setTimeout(() => {
      api.saveProgress({ video_id: video.id, item_type: 'video', item_id: String(video.id), last_sentence: currentCueIndex }).catch(() => {})
    }, 800)
    return () => window.clearTimeout(timer)
  }, [demoMode, video?.id, currentCueIndex])

  useEffect(() => {
    if (!video?.id) { setDictatedIndices(new Set()); return }
    try { const s = JSON.parse(localStorage.getItem('dictationStatus_' + video.id) || '[]'); setDictatedIndices(new Set(Array.isArray(s) ? s : [])) }
    catch { setDictatedIndices(new Set()) }
  }, [video?.id])

  useEffect(() => { setDictationText(''); setDictationFeedback(null) }, [currentCueIndex])

  useEffect(() => {
    if (!video?.id) { setRecordedIndices(new Set()); recordingBlobsRef.current = {}; return undefined }
    let cancelled = false
    recordingStore.getIndicesForVideo(video.id).then(async (indices) => {
      if (cancelled) return
      setRecordedIndices(new Set(indices))
      const blobs = {}
      await Promise.all(indices.map(async (i) => { const b = await recordingStore.get(video.id, i); if (b) blobs[i] = b }))
      if (!cancelled) recordingBlobsRef.current = blobs
    }).catch((err) => console.error('Failed to load recordings:', err))
    return () => { cancelled = true }
  }, [video?.id])

  useEffect(() => {
    if (!video?.id || demoMode) { setNotes({}); return undefined }
    let cancelled = false
    api.getNotes(video.id).then((r) => { if (!cancelled) setNotes(Object.fromEntries(unwrapList(r).map((n) => [n.subtitle_index, n.content]))) }).catch(() => {})
    return () => { cancelled = true }
  }, [demoMode, video?.id])

  useEffect(() => () => {
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop()
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop())
    recordingAudioRef.current?.pause()
    if (recordingObjectUrlRef.current) URL.revokeObjectURL(recordingObjectUrlRef.current)
  }, [])

  useEffect(() => {
    if (!video?.id || currentCueIndex <= 0) return
    localStorage.setItem(PLAYER_STORAGE_KEYS.lastSentencePrefix + video.id, String(currentCueIndex))
    localStorage.setItem(PLAYER_STORAGE_KEYS.lastVisitedVideo, JSON.stringify({ video_id: video.id, episode: video.episode, title: video.title, lastSentenceIndex: currentCueIndex }))
  }, [currentCueIndex, video])

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement))
    document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs)
    return () => { document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs) }
  }, [])

  useEffect(() => {
    if (!dictModal.open) return
    const onKey = (e) => { if (e.key === 'Escape') setDictModal((m) => ({ ...m, open: false })) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dictModal.open])

  const showActionMessage = useCallback((msg) => { setActionMessage(msg); window.setTimeout(() => setActionMessage(''), 1800) }, [])

  const clearAbLoop = useCallback(() => {
    abRangeRef.current = null
    setAbPoints([])
  }, [])

  const seekToCue = useCallback((index, autoplay = false) => {
    const nextIdx = Math.min(Math.max(index, 0), Math.max(transcript.length - 1, 0))
    const cue = transcript[nextIdx]
    if (!cue || !mediaRef.current) return
    const curAb = abRangeRef.current
    if (curAb && (cue.start < curAb[0] - 0.1 || cue.start >= curAb[1] - 0.05)) {
      abRangeRef.current = null
      setAbPoints([])
    }
    cancelPendingRestore()
    mediaRef.current.currentTime = cue.start; previousTimeRef.current = cue.start
    setCurrentTime(cue.start); setCurrentCueIndex(nextIdx)
    if (autoplay) mediaRef.current.play().catch(() => {})
  }, [cancelPendingRestore, transcript])

  const playMedia = useCallback((media) => {
    if (!media) return
    if (media.networkState === 0) media.load()
    if (pendingRestoreRef.current && media.readyState >= 1) applyPendingSeek(media)
    media.play?.()?.catch((err) => {
      setIsPlaying(false)
      if (media.error) showActionMessage('视频资源加载失败')
      else if (err?.name !== 'AbortError') showActionMessage('视频暂时无法播放')
    })
  }, [applyPendingSeek, showActionMessage])

  useEffect(() => {
    if (!offlineSupported || demoMode || !video?.episode) {
      setOfflineStatus({ status: 'none', progress: 0 })
      setPreferLocalMediaUrl('')
      return undefined
    }
    const ep = Number(video.episode)
    const cur = getOfflineEpisodeStatus(ep)
    setOfflineStatus(cur)
    const matched = cur.status === 'cached' && cur.localUrl && (!cur.videoUrl || cur.videoUrl === video.video_url)
    setPreferLocalMediaUrl(matched ? cur.localUrl : '')
    return subscribeOfflineEvents((evt) => {
      if (evt.status === 'cleared') {
        setOfflineStatus({ episode: ep, status: 'none', progress: 0 })
        setPreferLocalMediaUrl('')
        return
      }
      if (Number(evt.episode) !== ep) return
      setOfflineStatus(evt)
      if (evt.status === 'cached' && evt.localUrl) {
        showActionMessage(`第 ${ep} 期已缓存（${formatBytes(evt.sizeBytes)}）`)
        if (mediaRef.current?.paused && (mediaRef.current.currentTime || 0) < 0.5) {
          setPreferLocalMediaUrl(evt.localUrl)
        }
      } else if (evt.status === 'error') {
        showActionMessage(evt.message || '离线缓存失败，请重试')
      } else if (evt.status === 'none') {
        setPreferLocalMediaUrl('')
      }
    })
  }, [demoMode, offlineSupported, showActionMessage, video?.episode, video?.video_url])

  const handleOfflineCacheAction = useCallback(() => {
    if (!offlineSupported || demoMode || !video?.episode) return
    const ep = Number(video.episode)
    if (offlineStatus.status === 'downloading') {
      cancelOfflineDownload(ep)
      showActionMessage('已取消缓存')
      return
    }
    if (offlineStatus.status === 'cached') {
      setShowSettings(true)
      return
    }
    const videoUrl = playableMediaUrlOf(video)
    if (!videoUrl) return showActionMessage('暂无可缓存的视频地址')
    const started = startOfflineDownload({ episode: ep, title: video.title || '', cover: video.cover || '', videoUrl })
    setOfflineStatus(started)
    if (started.status === 'downloading') showActionMessage('开始缓存本集视频…')
    else if (started.status === 'error') showActionMessage(started.message || '启动缓存失败')
  }, [demoMode, offlineStatus.status, offlineSupported, showActionMessage, video])

  const handleDeleteOfflineCache = useCallback(() => {
    if (!offlineSupported || !video?.episode) return
    deleteOfflineEpisode(Number(video.episode))
    setOfflineStatus({ episode: Number(video.episode), status: 'none', progress: 0 })
    setPreferLocalMediaUrl('')
    showActionMessage('已删除本集本地缓存')
  }, [offlineSupported, showActionMessage, video?.episode])

  const clearHideControlsTimer = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current)
      hideControlsTimerRef.current = null
    }
  }, [])

  const scheduleHideControls = useCallback((delayMs = 3000) => {
    clearHideControlsTimer()
    hideControlsTimerRef.current = window.setTimeout(() => {
      hideControlsTimerRef.current = null
      setControlsVisible(false)
    }, delayMs)
  }, [clearHideControlsTimer])

  const revealControls = useCallback((autoHide = true, delayMs = 3000) => {
    setControlsVisible(true)
    if (autoHide && isPlaying) scheduleHideControls(delayMs)
    else clearHideControlsTimer()
  }, [clearHideControlsTimer, isPlaying, scheduleHideControls])

  const hideControlsNow = useCallback(() => {
    clearHideControlsTimer()
    manualHideAtRef.current = Date.now()
    setControlsVisible(false)
  }, [clearHideControlsTimer])

  useEffect(() => {
    if (isPlaying && !showSettings) scheduleHideControls(3000)
    else { clearHideControlsTimer(); setControlsVisible(true) }
    return clearHideControlsTimer
  }, [clearHideControlsTimer, isPlaying, scheduleHideControls, showSettings])

  const togglePlay = useCallback(() => { const m = mediaRef.current; if (m) { if (m.paused) playMedia(m); else m.pause() } }, [playMedia])
  const handleVideoSurfaceClick = useCallback(() => {
    if (!isPlaying) {
      togglePlay()
      return
    }
    if (controlsVisible) hideControlsNow()
    else revealControls(true, 3000)
  }, [controlsVisible, hideControlsNow, isPlaying, revealControls, togglePlay])

  const toggleVideoLoop = useCallback(() => {
    setVideoLoop((cur) => {
      const next = !cur
      if (next) setAutoNext(false)
      return next
    })
  }, [])

  const toggleAutoNext = useCallback(() => {
    setAutoNext((cur) => {
      const next = !cur
      if (next) setVideoLoop(false)
      return next
    })
  }, [])

  const toggleSingleLoop = useCallback(() => {
    setSingleLoop((cur) => {
      const next = !cur
      if (next) {
        setPauseAtEnd(false)
        if (abRangeRef.current || abPoints.length > 0) clearAbLoop()
      }
      return next
    })
  }, [abPoints.length, clearAbLoop])

  const togglePauseAtEnd = useCallback(() => {
    setPauseAtEnd((cur) => {
      const next = !cur
      if (next) {
        setSingleLoop(false)
        if (abRangeRef.current || abPoints.length > 0) clearAbLoop()
      }
      return next
    })
  }, [abPoints.length, clearAbLoop])
  const playCurrentCue = useCallback(() => seekToCue(currentCueIndex, true), [currentCueIndex, seekToCue])

  const downloadSubtitles = useCallback((format = 'dual') => {
    const content = transcript.map((cue, i) => {
      const lines = [i + 1, `${formatPlaybackTime(cue.start)} --> ${formatPlaybackTime(cue.end || cue.start)}`]
      if (format !== 'cn') lines.push(cue.text)
      if (format !== 'en') lines.push(cue.cn)
      return `${lines.join('\n')}\n`
    }).join('\n')
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `episode-${resolvedEpisode}-${format}-subtitles.txt`; a.click()
    URL.revokeObjectURL(url); setShowDownloadOptions(false); showActionMessage('字幕已下载')
  }, [resolvedEpisode, showActionMessage, transcript])

  const toggleItemFav = useCallback(async (itemType, itemId, curMap, setMap, label) => {
    if (!video?.id) return
    const favId = curMap[itemId], next = !favId
    setMap((c) => ({ ...c, [itemId]: next }))
    try {
      if (demoMode) setDemoFavorite(itemType, itemId, video.id, next)
      else if (next) {
        const created = unwrap(await api.addFavorite(video.id, itemType, itemId), null)
        setMap((c) => ({ ...c, [itemId]: created?.id ?? true }))
      } else if (favId) {
        await api.removeFavorite(favId)
        setMap((c) => { const copy = { ...c }; delete copy[itemId]; return copy })
      }
      showActionMessage(next ? label : '已取消收藏')
    } catch {
      setMap((c) => ({ ...c, [itemId]: favId || false }))
      showActionMessage('收藏操作失败')
    }
  }, [demoMode, showActionMessage, video?.id])

  const toggleFavorite = useCallback((cue = currentCue, idx = currentCueIndex) =>
    toggleItemFav('sentence', String(cue?.id ?? idx), sentenceFavoriteIds, setSentenceFavoriteIds, '已收藏句子'),
    [currentCue, currentCueIndex, sentenceFavoriteIds, toggleItemFav])

  const toggleVocabFavorite = useCallback((item, idx) =>
    item && toggleItemFav('vocab', String(item.id ?? item.word ?? idx), vocabFavoriteIds, setVocabFavoriteIds, '已收藏词汇'),
    [toggleItemFav, vocabFavoriteIds])

  const toggleVideoFavorite = useCallback(async () => {
    if (!video?.id) return
    const next = !isVideoFavorite; setIsVideoFavorite(next)
    try {
      if (demoMode) setDemoFavorite('video', video.id, video.id, next)
      else if (next) { const c = unwrap(await api.addFavorite(video.id, 'video', video.id), null); setVideoFavoriteId(c?.id ?? videoFavoriteId) }
      else if (videoFavoriteId) { await api.removeFavorite(videoFavoriteId); setVideoFavoriteId(null) }
      showActionMessage(next ? '已收藏视频' : '已取消收藏')
    } catch { setIsVideoFavorite(!next); showActionMessage('收藏操作失败') }
  }, [demoMode, isVideoFavorite, showActionMessage, video?.id, videoFavoriteId])

  const toggleVideoStudied = useCallback(async () => {
    if (!video?.id || videoProgressPending) return
    const next = !isVideoStudied; setIsVideoStudied(next); setVideoProgressPending(true)
    try {
      if (demoMode) setDemoProgress(video.id, next)
      else await api.saveProgress({ video_id: video.id, item_type: 'video', item_id: String(video.id), last_sentence: currentCueIndex, completed: next })
      showActionMessage(next ? '已标记为已学' : '已取消已学标记')
    } catch { setIsVideoStudied(!next); showActionMessage('标记操作失败') }
    finally { setVideoProgressPending(false) }
  }, [currentCueIndex, demoMode, isVideoStudied, showActionMessage, video?.id, videoProgressPending])

  const closeNotebookModal = useCallback(() => {
    setShowNotebookModal(false); setNotebookTarget(null); setNotebookMessage(null); setNotebookName(''); setNotebookAddingId(null)
  }, [])

  const openNotebookModal = useCallback(async (itemType, itemId, videoId = video?.id) => {
    if (itemId == null || itemId === '' || videoId == null || videoId === '') return showActionMessage('字幕数据加载中，请稍后再试')
    setNotebookTarget({ itemType, itemId: String(itemId), videoId }); setNotebookName(''); setNotebookMessage(null)
    setShowNotebookModal(true); setNotebooksLoading(true)
    try {
      setNotebooks(demoMode
        ? getDemoNotebooks().map((n) => ({ ...n, sentenceCount: n.items.filter((i) => i.itemType === 'sentence').length, vocabCount: n.items.filter((i) => i.itemType === 'vocab').length }))
        : unwrapNotebookList(await api.getNotebooks()))
    } catch { setNotebooks([]); setNotebookMessage({ type: 'error', text: '加载本子列表失败，请重试' }) }
    finally { setNotebooksLoading(false) }
  }, [demoMode, showActionMessage, video?.id])

  const finishNotebookAction = useCallback((msg) => {
    setIsInNotebook(true); setNotebookMessage({ type: 'success', text: msg }); showActionMessage(msg); window.setTimeout(closeNotebookModal, 1000)
  }, [closeNotebookModal, showActionMessage])

  const addToNotebook = useCallback(async (nb) => {
    if (!notebookTarget || notebookAddingId) return
    setNotebookAddingId(nb.id); setNotebookMessage(null)
    try {
      const r = demoMode
        ? addDemoNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
        : await api.addNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
      if (!r) throw new Error('empty')
      finishNotebookAction(`已加入本子：${nb.name}`)
    } catch { setNotebookMessage({ type: 'error', text: '添加失败，请重试' }) }
    finally { setNotebookAddingId(null) }
  }, [demoMode, finishNotebookAction, notebookAddingId, notebookTarget])

  const createNotebookAndAdd = useCallback(async () => {
    const name = notebookName.trim()
    if (!notebookTarget || !name || notebookCreating) return
    setNotebookCreating(true); setNotebookMessage(null)
    try {
      const created = unwrap(demoMode ? createDemoNotebook(name) : await api.createNotebook(name), null)
      const nb = created?.notebook ?? created
      if (!nb?.id) throw new Error('empty')
      const added = demoMode
        ? addDemoNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
        : await api.addNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
      if (!added) throw new Error('empty')
      setNotebooks((c) => [{ ...nb, sentenceCount: 0, vocabCount: 0 }, ...c])
      setNotebookName(''); finishNotebookAction(`已创建并加入本子：${nb.name || name}`)
    } catch { setNotebookMessage({ type: 'error', text: '创建本子失败，请重试' }) }
    finally { setNotebookCreating(false) }
  }, [demoMode, finishNotebookAction, notebookCreating, notebookName, notebookTarget])

  const toggleRecording = useCallback(async (index = currentCueIndex) => {
    if (!video?.id || !Number.isInteger(index)) return
    stopRecordingPlayback()
    if (recordingIndex === index) {
      if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop()
      setRecordingIndex(null); showActionMessage('已停止录音'); return
    }
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
      const chunks = [], recVid = video.id
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        if (mediaStreamRef.current === stream) mediaStreamRef.current = null
        if (!chunks.length) return
        const blob = new Blob(chunks, { type: mimeType || 'audio/webm' })
        try { recordingBlobsRef.current[index] = blob; await recordingStore.save(recVid, index, blob); setRecordedIndices((c) => new Set([...c, index])) }
        catch { showActionMessage('录音保存失败') }
      }
      setRecordingIndex(index); recorder.start(); showActionMessage('正在录音')
    } catch (err) {
      setRecordingIndex(null)
      window.alert(err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' ? '请允许麦克风权限以使用录音功能' : '录音失败，请检查麦克风设备')
    }
  }, [currentCueIndex, recordingIndex, showActionMessage, stopRecordingPlayback, video?.id])

  const playRecording = useCallback(async (index) => {
    if (!video?.id || !Number.isInteger(index)) return
    if (playingRecordingIndex === index) return stopRecordingPlayback()
    stopRecordingPlayback()
    try {
      const blob = recordingBlobsRef.current[index] || await recordingStore.get(video.id, index)
      if (!blob) { setRecordedIndices((c) => { const n = new Set(c); n.delete(index); return n }); return showActionMessage('录音不存在') }
      recordingBlobsRef.current[index] = blob
      const url = URL.createObjectURL(blob), audio = new Audio(url)
      recordingObjectUrlRef.current = url; recordingAudioRef.current = audio
      const release = () => {
        if (recordingAudioRef.current !== audio) return
        recordingAudioRef.current = null
        if (recordingObjectUrlRef.current === url) { URL.revokeObjectURL(url); recordingObjectUrlRef.current = null }
        setPlayingRecordingIndex(null)
      }
      audio.onended = release; audio.onerror = release
      await audio.play(); setPlayingRecordingIndex(index)
    } catch { stopRecordingPlayback(); showActionMessage('录音播放失败') }
  }, [playingRecordingIndex, showActionMessage, stopRecordingPlayback, video?.id])

  const deleteRecording = useCallback(async (index) => {
    if (!video?.id || !Number.isInteger(index)) return
    if (playingRecordingIndex === index) stopRecordingPlayback()
    try {
      await recordingStore.delete(video.id, index); delete recordingBlobsRef.current[index]
      setRecordedIndices((c) => { const n = new Set(c); n.delete(index); return n }); showActionMessage('录音已删除')
    } catch { showActionMessage('录音删除失败') }
  }, [playingRecordingIndex, showActionMessage, stopRecordingPlayback, video?.id])

  const openNoteSheet = useCallback((idx = currentCueIndex) => {
    if (demoMode) return showActionMessage('请登录后使用笔记功能')
    setCurrentCueIndex(idx); setNoteTargetIndex(idx); setNoteContent(notes[idx] || ''); setShowNoteSheet(true)
  }, [currentCueIndex, demoMode, notes, showActionMessage])

  const closeNoteSheet = useCallback(() => { if (!noteSaving) { setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('') } }, [noteSaving])

  const saveNote = useCallback(async () => {
    const content = noteContent.trim()
    if (!video?.id || noteTargetIndex === null || noteSaving || !content) return
    setNoteSaving(true)
    try {
      await api.saveNote(video.id, noteTargetIndex, content)
      setNotes((c) => ({ ...c, [noteTargetIndex]: content })); showActionMessage('笔记已保存')
      setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('')
    } catch { showActionMessage('笔记保存失败') } finally { setNoteSaving(false) }
  }, [noteContent, noteSaving, noteTargetIndex, showActionMessage, video?.id])

  const deleteNote = useCallback(async () => {
    if (!video?.id || noteTargetIndex === null || noteSaving) return
    setNoteSaving(true)
    try {
      await api.deleteNote(video.id, noteTargetIndex)
      setNotes((c) => { const n = { ...c }; delete n[noteTargetIndex]; return n }); showActionMessage('笔记已删除')
      setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('')
    } catch { showActionMessage('笔记删除失败') } finally { setNoteSaving(false) }
  }, [noteSaving, noteTargetIndex, showActionMessage, video?.id])

  const submitDictation = useCallback(() => {
    if (!currentCue || !dictationText.trim()) return
    const norm = (v) => v.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
    const correct = norm(dictationText) === norm(currentCue.text || '')
    setDictationFeedback({ correct, expected: currentCue.text })
    if (!correct || dictatedIndices.has(currentCueIndex)) return
    const next = new Set([...dictatedIndices, currentCueIndex]); setDictatedIndices(next)
    if (video?.id) localStorage.setItem('dictationStatus_' + video.id, JSON.stringify([...next]))
    const t = new Date(), k = `bb_dict_today_${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`
    localStorage.setItem(k, String((Number.parseInt(localStorage.getItem(k) || '0', 10) || 0) + 1))
  }, [currentCue, currentCueIndex, dictatedIndices, dictationText, video?.id])

  const selectPlaybackRate = useCallback((rate) => {
    setPlaybackRate(rate)
    if (mediaRef.current) mediaRef.current.playbackRate = rate
    localStorage.setItem(PLAYER_STORAGE_KEYS.playbackRate, String(rate))
    setShowSpeedMenu(false)
  }, [])

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        await (document.exitFullscreen?.() || document.webkitExitFullscreen?.())
        return
      }
      const c = playerContainerRef.current
      if (c?.requestFullscreen) await c.requestFullscreen()
      else if (c?.webkitRequestFullscreen) c.webkitRequestFullscreen()
      else mediaRef.current?.webkitEnterFullscreen?.()
    } catch {}
  }, [])

  const markAbPoint = useCallback(() => {
    const m = mediaRef.current
    const now = Number.isFinite(m?.currentTime) ? m.currentTime : currentTime
    if (!Number.isFinite(now)) return
    if (abPoints.length >= 2) {
      clearAbLoop()
      return
    }
    if (abPoints.length === 0) {
      setAbPoints([now])
      return
    }
    const a = abPoints[0]
    if (Math.abs(now - a) < 0.25) {
      clearAbLoop()
      return
    }
    const range = a < now ? [a, now] : [now, a]
    abRangeRef.current = range
    setSingleLoop(false)
    setPauseAtEnd(false)
    setAbPoints(range)
    if (m) {
      m.currentTime = range[0]
      previousTimeRef.current = range[0]
      setCurrentTime(range[0])
      setCurrentCueIndex(findActiveCueIndex(transcript, range[0]))
      if (m.paused) m.play().catch(() => {})
    }
  }, [abPoints, clearAbLoop, currentTime, transcript])

  const toggleIntensiveMode = useCallback(() => {
    setShadowingMode(false)
    setShowTranscript(true)
    setSelectedVocabIndex(null)
    setVocabDetail(null)
    setStudyMode((cur) => (cur === 'intensive' ? (lastSubtitleModeRef.current || 'dual') : 'intensive'))
  }, [])

  const moveCue = useCallback((dir) => {
    const next = adjacentCueIndex(currentCueIndex, dir, transcript.length)
    if (next >= 0) seekToCue(next, true)
  }, [currentCueIndex, seekToCue, transcript.length])

  const handleTimeUpdate = useCallback(() => {
    const m = mediaRef.current
    if (!m || !transcript.length) return
    const pending = pendingRestoreRef.current
    if (pending) {
      if (Math.abs(m.currentTime - pending.time) > 0.35) {
        if (m.readyState >= 1 && !m.seeking) applyPendingSeek(m)
        return
      }
      pendingRestoreRef.current = null
    }
    const time = m.currentTime, cue = transcript[currentCueIndex]
    const loopTarget = resolveLoopTarget({ currentTime: time, cue, singleLoop, abRange: abRangeRef.current })
    if (loopTarget !== null) {
      m.currentTime = loopTarget; previousTimeRef.current = loopTarget
      setCurrentTime(loopTarget); setCurrentCueIndex(findActiveCueIndex(transcript, loopTarget)); return
    }
    if (pauseAtEnd && cue && shouldPauseAtCueEnd({ previousTime: previousTimeRef.current, currentTime: time, cueEnd: cue.end })) {
      m.pause(); m.currentTime = cue.end; setCurrentTime(cue.end); previousTimeRef.current = cue.end; return
    }
    setCurrentTime(time)
    const nextIdx = findActiveCueIndex(transcript, time)
    if (nextIdx !== currentCueIndex) setCurrentCueIndex(nextIdx)
    previousTimeRef.current = time
  }, [applyPendingSeek, currentCueIndex, pauseAtEnd, singleLoop, transcript])

  const handleSeeked = useCallback((e) => {
    const time = e.currentTarget.currentTime
    const pending = pendingRestoreRef.current
    if (pending) {
      pendingRestoreRef.current = null
      if (Math.abs(time - pending.time) < 0.35 && pending.index >= 0 && pending.index < transcript.length) {
        previousTimeRef.current = time
        setCurrentTime(time)
        setCurrentCueIndex(pending.index)
        return
      }
    }
    const idx = findActiveCueIndex(transcript, time)
    previousTimeRef.current = time; setCurrentTime(time)
    if (idx >= 0) setCurrentCueIndex(idx)
  }, [transcript])

  const playWordAudio = useCallback((word, accent = 'us') => playDictAudio(word, wordAudioRef, accent), [])

  const lookupWordDirect = useCallback(async (term, subtitleIndex, event) => {
    event?.stopPropagation?.()
    const clean = String(term || '').trim()
    if (!clean) return
    setDictModal({ open: true, term: clean, data: null, loading: true, error: '' })
    try {
      const r = await api.lookupWord(clean, { videoId: video?.id, subtitleIndex })
      if (r?.success && r.data) setDictModal({ open: true, term: clean, data: r.data, loading: false, error: '' })
      else setDictModal({ open: true, term: clean, data: null, loading: false, error: r?.message || '未找到该词条' })
    } catch (err) {
      setDictModal({ open: true, term: clean, data: null, loading: false, error: err?.message || '查词失败，请重试' })
    }
  }, [video?.id])

  const renderEnglish = (cueIndex) => {
    const tokens = parsedCues[cueIndex]?.tokens
    if (!tokens) return null
    const checkActive = cueIndex === currentCueIndex
    return tokens.map((tok, i) => {
      const active = checkActive && Number.isFinite(tok.start) && Number.isFinite(tok.end) && tok.end >= tok.start && currentTime >= tok.start && currentTime < tok.end
      return (
        <span key={`${tok.text}-${i}`}>
          <span
            role="button" tabIndex={-1} aria-current={active ? 'true' : undefined}
            className={`cue-word ${active ? 'cue-word-active' : ''} ${tok.hue ? `keyword-highlight keyword-highlight-${tok.hue}` : ''}`}
            onClick={(e) => lookupWordDirect(tok.term, cueIndex, e)}
          >{tok.text}</span>{i < tokens.length - 1 ? ' ' : ''}
        </span>
      )
    })
  }

  const progressForCue = (cue) => {
    const s = Number(cue?.start), e = Number(cue?.end)
    return !Number.isFinite(s) || !Number.isFinite(e) || e <= s ? 0 : Math.min(Math.max(((currentTime - s) / (e - s)) * 100, 0), 100)
  }

  const renderCueProgress = (cue, idx) => idx === currentCueIndex && (
    <div className="transcript-item-progress" aria-label={`第${idx + 1}句播放进度`} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progressForCue(cue))}>
      <span className="transcript-item-progress-fill" style={{ width: `${progressForCue(cue)}%` }} />
    </div>
  )

  const renderMobileActions = (idx) => {
    const isFav = Boolean(sentenceFavoriteIds[String(transcript[idx]?.id ?? idx)])
    return (
      <div className="transcript-mobile-actions">
        <span className="transcript-mobile-index">#{idx + 1}</span>
        <button type="button" className={notes[idx] ? 'active' : ''} title={notes[idx] ? '编辑笔记' : '添加笔记'} onClick={(e) => { e.stopPropagation(); openNoteSheet(idx) }}><Icon name="squarePen" size={16} strokeWidth={1.8} /></button>
        <button type="button" className={isFav ? 'active' : ''} title="收藏句子" onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); toggleFavorite(transcript[idx], idx) }}><Icon name="star" size={16} strokeWidth={1.8} fill={isFav ? 'currentColor' : 'none'} /></button>
        <button type="button" title="加入复习本" onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); openNotebookModal('sentence', transcript[idx]?.id || idx, video?.id) }}><Icon name="bookOpen" size={16} strokeWidth={1.8} /></button>
        <button type="button" className={dictatedIndices.has(idx) ? 'active' : ''} title={dictatedIndices.has(idx) ? '已听写过 · 点击重做' : '听写这一句'} onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); setStudyMode('dictation') }}><Icon name="headphones" size={16} strokeWidth={1.8} /></button>
        <div className="transcript-mobile-actions-spacer" />
        <button type="button" className={recordingIndex === idx || recordedIndices.has(idx) ? 'active' : ''} title={recordingIndex === idx ? '停止录音' : recordedIndices.has(idx) ? '重新录音' : '开始录音'} onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); toggleRecording(idx) }}><Icon name="mic" size={16} strokeWidth={1.8} /></button>
      </div>
    )
  }

  const renderRecordingControls = (idx) => recordedIndices.has(idx) && (
    <div className="recording-controls" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="recording-play-button" title={playingRecordingIndex === idx ? '暂停' : '播放我的录音'} aria-label={playingRecordingIndex === idx ? '暂停' : '播放我的录音'} onClick={() => playRecording(idx)}>
        <SvgIcon path={playingRecordingIndex === idx ? SVG_PATHS.pause : SVG_PATHS.play} size={16} fill="currentColor" stroke="none" />
        <span>{playingRecordingIndex === idx ? '暂停' : '我的录音'}</span>
      </button>
      <span className="recording-controls-spacer" />
      <button type="button" className="recording-icon-button" title="重新录音" aria-label="重新录音" onClick={() => toggleRecording(idx)}><SvgIcon path={SVG_PATHS.refresh} size={16} /></button>
      <button type="button" className="recording-icon-button recording-delete-button" title="删除录音" aria-label="删除录音" onClick={() => deleteRecording(idx)}><Icon name="trash2" size={16} /></button>
    </div>
  )

  const renderCloze = (cue) => {
    if (!cue) return null
    let wi = 0
    return cue.text.split(/(\s+)/).map((tok, i) => (/^\s+$/.test(tok) ? tok : wi++ % 2 === 1 ? <input key={`${tok}-${i}`} className="cloze-input" aria-label="填空" defaultValue="" /> : <span key={`${tok}-${i}`}>{tok}</span>))
  }

  const renderTranscriptPanel = () => {
    if (studyMode === 'vocab') {
      const items = video.vocab || []
      if (selectedVocabIndex === null) {
        return (
          <section className="episode-transcript vocab-transcript">
            <div className="vocab-header">重点单词 &amp; 地道表达 {items.length} 条</div>
            <div className="transcript-scroll vocab-list">
              {items.map((item, idx) => (
                <button type="button" className="vocab-card" key={item.id || item.word || idx} onClick={() => { setSelectedVocabIndex(idx); setVocabDetail(item) }}>
                  <span className="vocab-card-index">{idx + 1}</span>
                  <span className="vocab-card-main"><strong>{item.word}</strong><small>{item.type}</small><span>{item.meaning || item.definition || item.translation || ''}</span></span>
                </button>
              ))}
            </div>
          </section>
        )
      }
      const idx = selectedVocabIndex, item = vocabDetail || items[idx] || {}
      const phUs = item.phonetic_us || item.ipa_us || item.phonetic || '', phUk = item.phonetic_uk || item.ipa_uk || ''
      const meaning = item.meaning || item.definition || item.translation || '暂无释义'
      const examples = Array.isArray(item.examples) && item.examples.length ? item.examples : [{ en: item.example_en || item.example || '', cn: item.example_zh || item.exampleCn || '' }]
      const colls = Array.isArray(item.collocations) ? item.collocations : []
      return (
        <section className="episode-transcript vocab-detail-panel">
          <div className="vocab-detail-toolbar">
            <button type="button" aria-label="返回词卡列表" onClick={() => { setSelectedVocabIndex(null); setVocabDetail(null) }}><SvgIcon path={SVG_PATHS.chevLeft} size={20} /></button>
            <div className="vocab-detail-counter">
              <button type="button" aria-label="上一词" disabled={idx <= 0} onClick={() => { setSelectedVocabIndex(idx - 1); setVocabDetail(items[idx - 1]) }}><SvgIcon path={SVG_PATHS.chevLeft} size={18} /></button>
              <span>{idx + 1}/{items.length}</span>
              <button type="button" aria-label="下一词" disabled={idx >= items.length - 1} onClick={() => { setSelectedVocabIndex(idx + 1); setVocabDetail(items[idx + 1]) }}><SvgIcon path={SVG_PATHS.chevRight} size={18} /></button>
            </div>
            <div className="vocab-detail-actions">
              <button type="button" aria-label="加入本子" onClick={() => openNotebookModal('vocab', item.id || item.word, video?.id)}><Icon name="bookOpen" size={20} /></button>
              <button type="button" className={vocabFavoriteIds[String(item.id ?? item.word ?? idx)] ? 'active' : ''} aria-label="收藏词汇" onClick={() => toggleVocabFavorite(item, idx)}><Icon name="star" size={20} /></button>
            </div>
          </div>
          <div className="vocab-detail-scroll">
            <div className="vocab-detail-heading"><h2>{item.word}</h2><span>{item.type || item.pos || '单词'}</span></div>
            <div className="vocab-detail-phonetics">
              {phUs && <div><span>US</span><strong>/{phUs.replace(/^\/|\/$/g, '')}/</strong><button type="button" aria-label="播放美式发音" onClick={() => playWordAudio(item.word, 'us')}><Icon name="volume2" size={16} /></button></div>}
              {phUk && <div><span>UK</span><strong>/{phUk.replace(/^\/|\/$/g, '')}/</strong><button type="button" aria-label="播放英式发音" onClick={() => playWordAudio(item.word, 'uk')}><Icon name="volume2" size={16} /></button></div>}
            </div>
            <div className="vocab-detail-definition"><span>{item.pos || item.type || '单词'}</span><p>{meaning}</p></div>
            {item.definition && item.definition !== meaning && <div className="vocab-detail-english"><h3>英文释义</h3><p>{item.definition}</p></div>}
            {examples.some((ex) => ex.en || ex.cn) && <div className="vocab-detail-examples"><h3>例句</h3>{examples.filter((ex) => ex.en || ex.cn).map((ex, i) => <div key={`${ex.en}-${i}`}><p>{ex.en}</p><p>{ex.cn}</p></div>)}</div>}
            {colls.length > 0 && <div className="vocab-detail-collocations"><h3>常见搭配</h3><div>{colls.map((c) => <span key={c}>{c}</span>)}</div></div>}
            <div className="vocab-detail-more">
              <button type="button" onClick={() => window.open(`https://www.google.com/search?q=${encodeURIComponent(item.word)}+meaning`, '_blank', 'noopener,noreferrer')}>Google 翻译</button>
              <button type="button" onClick={() => window.open(`https://dict.youdao.com/result?word=${encodeURIComponent(item.word)}&lang=en`, '_blank', 'noopener,noreferrer')}>有道词典</button>
            </div>
          </div>
        </section>
      )
    }
    if (studyMode === 'intensive') {
      return (
        <section className="episode-transcript intensive-transcript">
          <div className="intensive-header">精读模式 · 第 {currentCueIndex + 1} 句 / 共 {transcript.length} 句</div>
          <div className="transcript-scroll">
            {transcript.map((cue, idx) => (
              <article ref={(n) => setTranscriptItemRef(idx, n)} key={cue.id || cue.start} className={`intensive-item ${idx === currentCueIndex ? 'active' : ''}`} onClick={() => seekToCue(idx, isPlaying)}>
                <div className="subtitle-en-text">{renderEnglish(idx)}</div>
                <div className="subtitle-cn-text">{cue.cn}</div>
                {renderCueProgress(cue, idx)}
                {cue.analysis && <div className="intensive-analysis">
                  {cue.analysis.takeaway && <p><strong>学习要点</strong> {cue.analysis.takeaway}</p>}
                  {cue.analysis.phonetics && <p><strong>发音提示</strong> {cue.analysis.phonetics}</p>}
                  {Array.isArray(cue.analysis.expressions) && cue.analysis.expressions.length > 0 && <div><strong>地道表达</strong>{cue.analysis.expressions.map((ex) => <p key={ex.phrase}><b>{ex.phrase}</b>：{ex.explanation}</p>)}</div>}
                </div>}
                {renderMobileActions(idx)}
              </article>
            ))}
          </div>
        </section>
      )
    }
    return (
      <section className="episode-transcript">
        <div className="transcript-panel-head">
          <span className="transcript-panel-title">台词工作台</span>
          <span className="transcript-panel-meta">第 {currentCueIndex + 1} / {transcript.length} 句 · 点词查释义</span>
        </div>
        <div className="transcript-scroll">
          {transcript.map((cue, idx) => {
            const isFav = Boolean(sentenceFavoriteIds[String(cue.id ?? idx)])
            return (
              <div key={cue.id || cue.start} ref={(n) => setTranscriptItemRef(idx, n)} role="button" tabIndex={0} className={`transcript-item ${idx === currentCueIndex ? 'active' : ''}`} onClick={() => seekToCue(idx, isPlaying)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seekToCue(idx, isPlaying) } }}>
                <div className="transcript-item-top">
                  <span className="transcript-index">#{idx + 1}</span>
                  <span className="transcript-time">{formatPlaybackTime(cue.start)}</span>
                  <div className="transcript-actions">
                    <button type="button" className={dictatedIndices.has(idx) ? 'active' : ''} title={dictatedIndices.has(idx) ? '已听写过 · 点击重做' : '听写这一句'} onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); setStudyMode('dictation') }}><Icon name="headphones" size={15} strokeWidth={1.8} /></button>
                    <button type="button" className={recordingIndex === idx || recordedIndices.has(idx) ? 'active' : ''} title={recordingIndex === idx ? '停止录音' : recordedIndices.has(idx) ? '重新录音' : '跟读录音'} onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); toggleRecording(idx) }}><Icon name="mic" size={15} strokeWidth={1.8} /></button>
                    <button type="button" className={notes[idx] ? 'active' : ''} title={notes[idx] ? '编辑笔记' : '添加笔记'} onClick={(e) => { e.stopPropagation(); openNoteSheet(idx) }}><Icon name="squarePen" size={15} strokeWidth={1.8} /></button>
                    <button type="button" className={isFav ? 'active' : ''} title="收藏句子" onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); toggleFavorite(cue, idx) }}><Icon name="star" size={15} strokeWidth={1.8} fill={isFav ? 'currentColor' : 'none'} /></button>
                    <button type="button" title="加入复习本" onClick={(e) => { e.stopPropagation(); setCurrentCueIndex(idx); openNotebookModal('sentence', cue.id || idx, video?.id) }}><Icon name="bookOpen" size={15} strokeWidth={1.8} /></button>
                  </div>
                </div>
                <div className="transcript-content">
                  {studyMode !== 'cn' && <div className="subtitle-en-text">{studyMode === 'cloze' ? renderCloze(cue) : renderEnglish(idx)}</div>}
                  {studyMode !== 'en' && <div className="subtitle-cn-text">{cue.cn}</div>}
                </div>
                {studyMode !== 'cloze' && renderRecordingControls(idx)}
                {renderMobileActions(idx)}
                {renderCueProgress(cue, idx)}
              </div>
            )
          })}
        </div>
      </section>
    )
  }

  if (loading) return <div className="episode-state">加载中…</div>
  if (!video) return <div className="episode-state"><h2>第 {resolvedEpisode} 期不存在</h2>{!demoMode && <Link to="/">返回首页</Link>}</div>

  const progress = duration > 0 ? Math.min((currentTime / duration) * 100, 100) : 0
  const cueStart = Number(currentCue?.start), cueEnd = Number(currentCue?.end), cueDuration = cueEnd > cueStart ? cueEnd - cueStart : 0
  const cueProgress = progressForCue(currentCue)
  const badgeVocab = showVocabMeanings ? (parsedCues[currentCueIndex]?.badgeVocab || []) : []
  const mobilePrimaryMode = (!shadowingMode && MOBILE_PRIMARY_MODES.find((m) => m.id === studyMode)) || { id: 'subtitle', label: '字幕' }
  const cycleMobilePrimaryMode = () => {
    const ci = MOBILE_PRIMARY_MODES.findIndex((m) => m.id === studyMode)
    const next = ci === -1 ? MOBILE_PRIMARY_MODES[2] : MOBILE_PRIMARY_MODES[(ci + 1) % MOBILE_PRIMARY_MODES.length]
    setStudyMode(next.id); setShadowingMode(false); setShowTranscript(true); setSelectedVocabIndex(null); setVocabDetail(null)
  }
  const sourceUrl = video.youtube_url || video.source_url || video.original_url || video.url

  return (
    <div
      className="episode-page"
      style={{
        '--mobile-player-width': mobilePlayerSize.width ? `${mobilePlayerSize.width}px` : '100%',
        '--mobile-player-height': mobilePlayerSize.height ? `${mobilePlayerSize.height}px` : 'calc(56.25vw + 42px)',
        '--subtitle-font-size': `${subtitleFontSize}px`,
        '--subtitle-cn-font-size': `${Math.max(11, subtitleFontSize - 1)}px`,
      }}
    >
      <header className="episode-header">
        <div className="episode-header-left">
          {demoMode
            ? <button type="button" className="header-home-link" onClick={() => showActionMessage('当前为试用课程')}><SvgIcon path={SVG_PATHS.chevLeft} size={16} /> <span>返回</span></button>
            : <Link to="/" className="header-home-link"><SvgIcon path={SVG_PATHS.chevLeft} size={16} /> <span>课程库</span></Link>}
          <span className="header-ep-badge">EP {video.episode}</span>
          <h1 className="header-ep-title" title={video.title}>{video.title}</h1>
          {!demoMode && (
            <div className="header-ep-pager">
              {video.prevVideo && <Link to={`/episode/${video.prevVideo.episode}`} className="header-nav-link" title={`上一期：${video.prevVideo.title}`} aria-label="上一期"><SvgIcon path={SVG_PATHS.chevLeft} size={15} /></Link>}
              {video.nextVideo && <Link to={`/episode/${video.nextVideo.episode}`} className="header-nav-link next" title={`下一期：${video.nextVideo.title}`} aria-label="下一期"><SvgIcon path={SVG_PATHS.chevRight} size={15} /></Link>}
            </div>
          )}
        </div>
        <nav className="header-mode-tabs" aria-label="学习模式">
          {STUDY_MODES.map((m) => <button type="button" key={m.id} className={studyMode === m.id ? 'active' : ''} onClick={() => { setStudyMode(m.id); setShowTranscript(true); if (m.id !== 'vocab') { setSelectedVocabIndex(null); setVocabDetail(null) } }}>{m.label}</button>)}
        </nav>
        <div className="episode-header-actions">
          <button type="button" title="导出字幕" aria-label="导出字幕" onClick={() => setShowDownloadOptions(true)}><SvgIcon path={SVG_PATHS.download} size={18} /></button>
          <button type="button" className={`subtitle-visibility-button ${showTranscript ? '' : 'active'}`} title={showTranscript ? '隐藏台词栏' : '显示台词栏'} aria-label={showTranscript ? '隐藏台词栏' : '显示台词栏'} onClick={() => setShowTranscript(!showTranscript)}><Icon name={showTranscript ? 'eye' : 'eyeOff'} size={18} /></button>
          <button type="button" title="播放设置" aria-label="播放设置" onClick={() => setShowSettings(true)}><Icon name="settings" size={18} /></button>
        </div>
      </header>

      <div className={`episode-main ${studyMode === 'dictation' ? 'dictation-layout' : ''} ${shadowingMode ? 'shadowing-layout' : ''}`}>
        <section className="episode-player-col">
          <div className="mobile-sticky-player">
            <div className="episode-player-padding">
              <div className="player-fs-container" ref={playerContainerRef}>
                <div className="player-fs-inner">
                  <div
                    className={`video-aspect${isPlaying && !controlsVisible ? ' controls-hidden' : ''}`}
                    onMouseMove={() => {
                      if (isPlaying && Date.now() - manualHideAtRef.current > 400 && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) revealControls(true, 3000)
                    }}
                    onMouseLeave={() => {
                      if (isPlaying && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) scheduleHideControls(800)
                    }}
                  >
                    <video
                      ref={mediaRef} className={videoHidden ? 'video-hidden' : undefined} src={preferLocalMediaUrl || playableMediaUrlOf(video)}
                      poster={video?.cover || ''}
                      playsInline webkit-playsinline="true" x5-video-player-type="h5" x5-playsinline="true" preload="auto"
                      onClick={handleVideoSurfaceClick}
                      onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration); e.currentTarget.playbackRate = playbackRate; applyPendingSeek(e.currentTarget) }}
                      onCanPlay={(e) => { if (pendingRestoreRef.current && !e.currentTarget.seeking) applyPendingSeek(e.currentTarget) }}
                      onTimeUpdate={handleTimeUpdate} onSeeked={handleSeeked}
                      onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)}
                      onError={() => { if (preferLocalMediaUrl) setPreferLocalMediaUrl('') }}
                      onEnded={() => {
                        setIsPlaying(false)
                        if (!demoMode && video?.id && !isVideoStudied) {
                          setIsVideoStudied(true)
                          api.saveProgress({ video_id: video.id, item_type: 'video', item_id: String(video.id), last_sentence: Math.max(0, transcript.length - 1), completed: true }).catch(() => {})
                        }
                        if (videoLoop && mediaRef.current) { mediaRef.current.currentTime = 0; mediaRef.current.play().catch(() => {}); return }
                        if (!demoMode && autoNext && video.nextVideo) navigate(`/episode/${video.nextVideo.episode}`)
                      }}
                    />
                    <div className="video-top-overlay" onClickCapture={() => { if (isPlaying) revealControls(true, 3000) }}>
                      <div className="video-overlay-left">
                        {demoMode
                          ? <button type="button" className="video-overlay-button" title="首页" aria-label="首页" onClick={() => showActionMessage('当前为试用课程')}><Icon name="home" size={16} /></button>
                          : <Link to="/" className="video-overlay-button" title="首页" aria-label="首页"><Icon name="home" size={16} /></Link>}
                        {!demoMode && video.prevVideo && <Link to={`/episode/${video.prevVideo.episode}`} className="video-overlay-button" title="上一期" aria-label="上一期"><SvgIcon path={SVG_PATHS.chevLeft} size={16} /></Link>}
                        {!demoMode && video.nextVideo && <Link to={`/episode/${video.nextVideo.episode}`} className="video-overlay-button" title="下一期" aria-label="下一期"><SvgIcon path={SVG_PATHS.chevRight} size={16} /></Link>}
                      </div>
                      <div className="video-title-badge">
                        {badgeVocab.map((item, idx) => <span key={item.id || idx} className="badge-vocab-item"><strong>{item.word}</strong><span>{item.meaning || item.definition || item.translation || item.type}</span></span>)}
                      </div>
                      <div className="video-overlay-right">
                        {offlineSupported && !demoMode && (
                          <button
                            type="button"
                            className={`video-overlay-button ${offlineStatus.status === 'cached' ? 'cached-active' : offlineStatus.status === 'downloading' ? 'caching-active' : ''}`}
                            title={offlineStatus.status === 'cached' ? '已离线缓存（点击管理）' : offlineStatus.status === 'downloading' ? `缓存中 ${offlineStatus.progress || 0}%（点击取消）` : '缓存本集视频'}
                            aria-label={offlineStatus.status === 'cached' ? '已离线缓存' : offlineStatus.status === 'downloading' ? '取消离线缓存' : '缓存本集视频'}
                            onClick={handleOfflineCacheAction}
                          >
                            {offlineStatus.status === 'downloading'
                              ? <span className="video-overlay-progress">{offlineStatus.progress || 0}%</span>
                              : <Icon name={offlineStatus.status === 'cached' ? 'hardDrive' : 'download'} size={16} />}
                          </button>
                        )}
                        <button type="button" className={`video-overlay-button ${isVideoFavorite ? 'favorite-active' : ''}`} title={isVideoFavorite ? '取消收藏' : '收藏'} aria-label={isVideoFavorite ? '取消收藏' : '收藏'} onClick={toggleVideoFavorite}><Icon name="star" size={16} /></button>
                        <button type="button" disabled={videoProgressPending} aria-busy={videoProgressPending} className={`video-overlay-button ${isVideoStudied ? 'studied-active' : ''}`} title={isVideoStudied ? '标记未学' : '标记已学'} aria-label={isVideoStudied ? '标记未学' : '标记已学'} onClick={toggleVideoStudied}><SvgIcon path={SVG_PATHS.checkCircle} size={16} /></button>
                        <button type="button" className="video-overlay-button mobile-more-button" title="更多" aria-label="更多" onClick={() => setShowSettings(true)}><Icon name="moreHorizontal" size={16} /></button>
                        <button type="button" className="video-overlay-button desktop-video-settings" title="设置" aria-label="设置" onClick={() => setShowSettings(true)}><Icon name="moreHorizontal" size={16} /></button>
                      </div>
                    </div>
                    <div className="custom-controls" onClickCapture={() => { if (isPlaying) revealControls(true, 3000) }}>
                      <span className="time-text">{formatPlaybackTime(currentTime)}</span>
                      <div className="progress-bar" onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect(), pct = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1)
                        if (mediaRef.current && duration) {
                          cancelPendingRestore()
                          const target = pct * duration
                          const curAb = abRangeRef.current
                          if (curAb && (target < curAb[0] - 0.1 || target >= curAb[1] - 0.05)) clearAbLoop()
                          mediaRef.current.currentTime = target
                          previousTimeRef.current = target
                          setCurrentTime(target)
                        }
                      }}>
                        {duration > 0 && abRange && <div className="progress-ab-range" style={{ left: `${(abRange[0] / duration) * 100}%`, width: `${Math.max(((abRange[1] - abRange[0]) / duration) * 100, 1)}%` }} />}
                        {duration > 0 && abPoints.length === 1 && <span className="progress-ab-marker" style={{ left: `${(abPoints[0] / duration) * 100}%` }} />}
                        <div className="progress-fill" style={{ width: `${progress}%` }}><span className="progress-thumb" /></div>
                      </div>
                      <span className="time-text">{duration ? formatPlaybackTime(duration) : video.duration || '--:--'}</span>
                      <button type="button" className="fullscreen-control" onClick={toggleFullscreen} title={isFullscreen ? '退出全屏' : '全屏播放'} aria-label={isFullscreen ? '退出全屏' : '全屏播放'}><SvgIcon path={SVG_PATHS.fullscreen} size={14} /></button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="player-toolbar">
                <div className="toolbar-group toolbar-transport-group">
                  <button type="button" className="toolbar-button transport-button" onClick={() => moveCue(-1)} title="上一句"><span className="transport-icon"><SvgIcon path={SVG_PATHS.skipBack} size={17} /></span><span>上一句</span></button>
                  <button type="button" className="toolbar-button transport-button play-button" onClick={togglePlay} title={isPlaying ? '暂停' : '播放'}><span className="play-icon"><SvgIcon path={isPlaying ? SVG_PATHS.pause : SVG_PATHS.play} size={18} fill="currentColor" stroke="none" /></span><span>{isPlaying ? '暂停' : '播放'}</span></button>
                  <button type="button" className="toolbar-button transport-button" onClick={() => moveCue(1)} title="下一句"><span className="transport-icon"><SvgIcon path={SVG_PATHS.skipForward} size={17} /></span><span>下一句</span></button>
                </div>
                <span className="toolbar-divider" />
                <div className="toolbar-group toolbar-loop-group">
                  <button type="button" className={`toolbar-button ${abPoints.length > 0 ? 'selected' : ''}`} onClick={markAbPoint} title={abPoints.length === 0 ? '设置 A 点开始 A/B 复读' : abPoints.length === 1 ? '设置 B 点开启复读' : '点击退出 A/B 复读'}><SvgIcon path={SVG_PATHS.ab} size={17} /><span>{abPoints.length === 0 ? 'A/B复读' : abPoints.length === 1 ? '设B点' : '退出A-B'}</span></button>
                  <button type="button" className={`toolbar-button ${singleLoop ? 'selected' : ''}`} onClick={toggleSingleLoop} title="单句循环"><SvgIcon path={SVG_PATHS.loop} size={17} viewBox="0 0 20 20" fill="currentColor" stroke="none" /><span>单句循环</span></button>
                  <button type="button" className={`toolbar-button ${pauseAtEnd ? 'selected' : ''}`} onClick={togglePauseAtEnd} title="句尾停顿"><SvgIcon path={SVG_PATHS.pauseEnd} size={17} fill="currentColor" stroke="none" /><span>句尾停顿</span></button>
                  <button type="button" className={`toolbar-button mobile-intensive-button ${studyMode === 'intensive' ? 'selected' : ''}`} onClick={toggleIntensiveMode} title={studyMode === 'intensive' ? '切回字幕' : '切换精讲'}><Icon name="headphones" size={17} /><span>{studyMode === 'intensive' ? '字幕' : '精讲'}</span></button>
                </div>
                <span className="toolbar-divider" />
                <div className="toolbar-group toolbar-side-group">
                  <div className="speed-control">
                    <button type="button" className={`toolbar-button ${showSpeedMenu || playbackRate !== 1 ? 'selected' : ''}`} onClick={() => setShowSpeedMenu((v) => !v)} title="播放倍速" aria-expanded={showSpeedMenu}><SvgIcon path={SVG_PATHS.speed} size={17} fill="currentColor" stroke="none" /><span>{playbackRate === 1 ? '倍速' : `${playbackRate}x`}</span></button>
                    {showSpeedMenu && <div className="speed-menu" role="menu">{PLAYBACK_RATES.map((r) => <button type="button" role="menuitem" key={r} className={playbackRate === r ? 'active' : ''} onClick={() => selectPlaybackRate(r)}>{r === 1 ? '正常' : `${r}x`}</button>)}</div>}
                  </div>
                  <button type="button" className={`toolbar-button ${videoHidden ? 'selected' : ''}`} onClick={() => setVideoHidden(!videoHidden)} title={videoHidden ? '显示画面' : '纯音频盲听'}><Icon name={videoHidden ? 'eye' : 'eyeOff'} size={17} /><span>{videoHidden ? '显画面' : '盲听'}</span></button>
                  <button type="button" className={`toolbar-button ${isFullscreen ? 'selected' : ''}`} onClick={toggleFullscreen} title={isFullscreen ? '退出全屏' : '全屏'}><SvgIcon path={SVG_PATHS.fullscreen} size={17} fill="currentColor" stroke="none" /><span>{isFullscreen ? '退出' : '全屏'}</span></button>
                </div>
              </div>
            </div>
            <nav className="mobile-mode-tabs" aria-label="移动端学习模式">
              <button type="button" className={!shadowingMode && MOBILE_PRIMARY_MODES.some((m) => m.id === studyMode) ? 'active' : ''} onClick={cycleMobilePrimaryMode}>
                <span className="mobile-primary-mode-label">{mobilePrimaryMode.label}<svg className="mobile-primary-mode-switch-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 7h12m0 0l-4-4m4 4l-4 4M16 17H4m0 0l4 4m-4-4l4-4" /></svg></span>
              </button>
              {MOBILE_MODE_MAP.map((m) => (
                <button type="button" key={m.id} className={(shadowingMode && m.id === 'en') || (studyMode === m.id && m.id !== 'en') ? 'active' : ''} onClick={() => { setStudyMode(m.id); setShadowingMode(m.id === 'en'); setShowTranscript(true); if (m.id !== 'vocab') { setSelectedVocabIndex(null); setVocabDetail(null) } }}>{m.label}</button>
              ))}
            </nav>
          </div>
          <div className="episode-player-below">
            <div className="current-cue-card">
              <div className="current-cue-header">
                <div className="current-cue-actions">
                  <span className="current-cue-index">第 {currentCueIndex + 1} / {transcript.length} 句</span>
                  <button type="button" className="switch-dictation-button" onClick={() => { setShadowingMode(false); setStudyMode('dictation') }}>进入听写</button>
                </div>
                <div className="current-cue-tools">
                  <button type="button" className={notes[currentCueIndex] ? 'active' : ''} title={notes[currentCueIndex] ? '编辑笔记' : '添加笔记'} aria-label={notes[currentCueIndex] ? '编辑笔记' : '添加笔记'} onClick={() => openNoteSheet(currentCueIndex)}><Icon name="squarePen" size={16} strokeWidth={1.8} /></button>
                  <button type="button" className={isFavorite ? 'active' : ''} title="收藏句子" aria-label="收藏句子" onClick={() => toggleFavorite()}><Icon name="star" size={16} strokeWidth={1.8} fill={isFavorite ? 'currentColor' : 'none'} /></button>
                  <button type="button" className={isInNotebook ? 'active' : ''} title="加入复习本" aria-label="加入复习本" onClick={() => openNotebookModal('sentence', currentCue?.id || currentCueIndex, video?.id)}><Icon name="bookOpen" size={16} strokeWidth={1.8} /></button>
                  <button type="button" title={recordingIndex === currentCueIndex ? '停止录音' : recordedIndices.has(currentCueIndex) ? '重新录音' : '跟读录音'} aria-label={recordingIndex === currentCueIndex ? '停止录音' : recordedIndices.has(currentCueIndex) ? '重新录音' : '跟读录音'} className={`record-button ${recordingIndex === currentCueIndex || recordedIndices.has(currentCueIndex) ? 'active' : ''}`} onClick={() => toggleRecording(currentCueIndex)}><Icon name="mic" size={16} strokeWidth={1.8} /></button>
                </div>
              </div>
              <div className="current-cue-body">
                {shadowingMode ? (
                  <div className="shadowing-panel">
                    <div className="shadowing-en" style={{ fontSize: `${subtitleFontSize}px` }}>{currentCue && renderEnglish(currentCueIndex)}</div>
                    <div className="shadowing-cn">{currentCue?.cn}</div>
                    <div className="shadowing-actions">
                      <button type="button" onClick={playCurrentCue}><SvgIcon path={SVG_PATHS.play} size={16} fill="currentColor" stroke="none" />重播</button>
                      <button type="button" onClick={() => moveCue(1)}>下一句<SvgIcon path={SVG_PATHS.skipForward} size={16} /></button>
                    </div>
                  </div>
                ) : studyMode === 'dictation' ? (
                  <div className="dictation-panel">
                    <div className="dictation-panel-top">
                      <span className="dictation-index">{currentCueIndex + 1} / {transcript.length}</span>
                      <button type="button" className="dictation-play-button" aria-label="听一遍" onClick={playCurrentCue}><SvgIcon path={SVG_PATHS.play} size={28} fill="currentColor" stroke="none" /></button>
                    </div>
                    <textarea rows="2" value={dictationText} onChange={(e) => { setDictationText(e.target.value); setDictationFeedback(null) }} onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitDictation() }
                      if (e.key === 'Escape') { e.preventDefault(); setDictationText(''); setDictationFeedback(null); moveCue(1) }
                    }} placeholder="💭 你听到了什么？" />
                    <div className="dictation-actions">
                      <button type="button" onClick={() => setShowDictationInitials(!showDictationInitials)}><span aria-hidden="true">🔠</span><span>{showDictationInitials ? '隐藏首字母' : '看首字母'}</span></button>
                      <button type="button" onClick={() => setShowDictationChinese(!showDictationChinese)}><span aria-hidden="true">📖</span><span>{showDictationChinese ? '隐藏中文' : '看中文'}</span></button>
                      <button type="button" onClick={() => { setDictationText(''); moveCue(1) }}><span aria-hidden="true">⏭</span><span>跳过</span></button>
                    </div>
                    {showDictationInitials && currentCue && <p className="dictation-hint">{currentCue.text.split(/\s+/).map((w) => `${w[0] || ''}__`).join(' ')}</p>}
                    {showDictationChinese && currentCue && <p className="dictation-hint">{currentCue.cn}</p>}
                    {dictationFeedback && <div className={`dictation-feedback ${dictationFeedback.correct ? 'correct' : 'incorrect'}`}><strong>{dictationFeedback.correct ? '听写正确' : '再检查一下'}</strong>{!dictationFeedback.correct && <span>正确句子：{dictationFeedback.expected}</span>}</div>}
                    <button type="button" className="dictation-submit" disabled={!dictationText.trim()} onClick={submitDictation}>⏎ 提交</button>
                    <div className="dictation-shortcuts"><kbd>Enter</kbd> 提交<span>·</span><kbd>Esc</kbd> 跳过</div>
                  </div>
                ) : currentCue && <>
                  <div className="current-cue-en" style={{ fontSize: `${subtitleFontSize}px` }}>{studyMode === 'cloze' ? renderCloze(currentCue) : renderEnglish(currentCueIndex)}</div>
                  <div className="current-cue-cn">{currentCue.cn}</div>
                </>}
              </div>
              {studyMode !== 'cloze' && renderRecordingControls(currentCueIndex)}
              {currentCue && (
                <div className="current-cue-progress" role="progressbar" aria-label="当前句子播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(cueProgress)} onClick={(e) => {
                  if (!mediaRef.current || !cueDuration) return
                  const r = e.currentTarget.getBoundingClientRect()
                  const t = cueStart + Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * cueDuration
                  mediaRef.current.currentTime = t; previousTimeRef.current = t; setCurrentTime(t)
                }}>
                  <span className="current-cue-progress-track"><span className="current-cue-progress-fill" style={{ width: `${cueProgress}%` }} /></span>
                </div>
              )}
            </div>
          </div>
          {studyMode === 'dictation' && <p className="dictation-hidden-message">听写模式下字幕已隐藏</p>}
        </section>

        {studyMode !== 'dictation' && !shadowingMode && (showTranscript ? renderTranscriptPanel() : (
          <section className="transcript-hidden-panel" aria-label="字幕已隐藏">
            <div className="transcript-hidden-list" aria-hidden="true">{renderTranscriptPanel()}</div>
            <div className="transcript-hidden-overlay"><button type="button" onClick={() => setShowTranscript(true)}><Icon name="eye" size={20} /><span>点击显示字幕</span></button></div>
          </section>
        ))}
      </div>

      <nav className="mobile-bottom-nav" aria-label="移动端控制">
        <div className="mobile-bottom-nav-links">
          <Link to="/" aria-label="首页"><Icon name="home" size={24} /><span>首页</span></Link>
          <Link to="/favorites" aria-label="收藏"><Icon name="heart" size={24} /><span>收藏</span></Link>
          <Link to="/notebooks" aria-label="复习"><Icon name="bookOpen" size={24} /><span>复习</span></Link>
          <Link to="/settings" aria-label="设置"><Icon name="settings" size={24} /><span>设置</span></Link>
        </div>
      </nav>

      {actionMessage && <div className="action-toast" role="status">{actionMessage}</div>}

      {showSettings && (
        <div className="settings-overlay" onClick={() => setShowSettings(false)}>
          <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
            <div className="settings-panel-header"><h3>设置</h3><button type="button" data-native-back-close aria-label="关闭设置" onClick={() => setShowSettings(false)}>×</button></div>
            <div className="settings-panel-body">
              <div className="setting-section">
                <span className="setting-label">字幕模式</span>
                <div className="setting-btn-row">{SUBTITLE_MODE_MAP.map((m) => <button type="button" key={m.id} className={!shadowingMode && studyMode === m.id ? 'active' : ''} onClick={() => { setShadowingMode(false); setStudyMode(m.id); setShowTranscript(true); setSelectedVocabIndex(null); setVocabDetail(null) }}>{m.label}</button>)}</div>
              </div>
              {[
                ['视频循环', '单集播完自动重头循环', videoLoop, toggleVideoLoop],
                ['顺序播放', '播完自动跳至下一期', autoNext, toggleAutoNext],
                ['单句循环', '反复循环播放当前句子', singleLoop, toggleSingleLoop],
                ['句末暂停', '每句结束自动暂停', pauseAtEnd, togglePauseAtEnd],
                ['显示视频画面', '关闭后仅保留音频进入盲听模式', !videoHidden, () => setVideoHidden((v) => !v)],
                ['重点词释义', '画面上显示当前句重点词的意思', showVocabMeanings, () => setShowVocabMeanings((v) => !v)],
              ].map(([label, desc, on, toggle]) => (
                <div key={label} className={`setting-row${desc ? ' setting-row-description' : ''}`}>
                  {desc ? <div><span>{label}</span><small>{desc}</small></div> : <span>{label}</span>}
                  <button type="button" aria-label={label} aria-pressed={Boolean(on)} className={`toggle ${on ? 'on' : ''}`} onClick={toggle}><span className="toggle-dot" /></button>
                </div>
              ))}
              <div className="setting-range-section">
                <div className="setting-row"><span>字幕字体大小</span><span className="setting-value">{subtitleFontSize}px</span></div>
                <input type="range" min="12" max="22" step="1" aria-label="字幕字体大小" value={subtitleFontSize} onChange={(e) => setSubtitleFontSize(Number(e.target.value))} className="setting-range" />
                <div className="setting-range-labels"><span>12px</span><span>22px</span></div>
              </div>
              <div className="setting-section">
                <span className="setting-label">外观</span>
                <div className="setting-btn-row">{[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([id, lbl]) => <button key={id} type="button" className={themeMode === id ? 'active' : ''} onClick={() => applyTheme(id)}>{lbl}</button>)}</div>
              </div>
              <div className="setting-row"><span>下载字幕</span><button type="button" className="setting-download-btn" onClick={() => { setShowSettings(false); setShowDownloadOptions(true) }}>下载</button></div>
              {offlineSupported && !demoMode && (
                <div className="setting-row setting-row-description">
                  <div>
                    <span>离线视频缓存</span>
                    <small>
                      {offlineStatus.status === 'cached'
                        ? `已缓存至本地（${formatBytes(offlineStatus.sizeBytes)}）`
                        : offlineStatus.status === 'downloading'
                          ? `正在缓存 ${offlineStatus.progress || 0}%`
                          : '缓存后弱网可零流量秒开本集'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="setting-download-btn"
                    onClick={offlineStatus.status === 'cached' ? handleDeleteOfflineCache : handleOfflineCacheAction}
                  >
                    {offlineStatus.status === 'cached' ? '删除缓存' : offlineStatus.status === 'downloading' ? '取消' : '缓存本集'}
                  </button>
                </div>
              )}
              {(video.author || sourceUrl) && (
                <div className="setting-info-section">
                  <span className="setting-label">视频信息</span>
                  <div className="setting-info-actions">
                    {video.author && <button type="button" onClick={() => { setShowSettings(false); navigate(`/?author=${encodeURIComponent(video.author)}`) }}><Icon name="user" size={16} />{video.author}</button>}
                    {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer"><span aria-hidden="true">▶</span>原链接</a>}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showDownloadOptions && (
        <div className="download-format-overlay" onClick={() => setShowDownloadOptions(false)}>
          <div className="download-format-modal" role="dialog" aria-modal="true" aria-labelledby="download-format-title" onClick={(e) => e.stopPropagation()}>
            <h3 id="download-format-title">选择下载格式</h3>
            <div className="download-format-options">
              {[['dual', '双语字幕', '英文 + 中文翻译', true], ['en', '纯英文', '仅英文原文', false], ['cn', '纯中文', '仅中文翻译', false]].map(([fmt, title, sub, active]) => (
                <button key={fmt} type="button" className={`download-format-option${active ? ' active' : ''}`} onClick={() => downloadSubtitles(fmt)}><strong>{title}</strong><small>{sub}</small></button>
              ))}
            </div>
            <button type="button" data-native-back-close className="download-format-cancel" onClick={() => setShowDownloadOptions(false)}>取消</button>
          </div>
        </div>
      )}

      {showNotebookModal && (
        <div className="notebook-overlay" onClick={closeNotebookModal}>
          <div className="notebook-modal" role="dialog" aria-modal="true" aria-labelledby="notebook-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="notebook-modal-header"><h3 id="notebook-modal-title"><Icon name="bookOpen" size={20} />加入本子</h3><button type="button" aria-label="关闭加入本子" onClick={closeNotebookModal}>×</button></div>
            <div className="notebook-create-row">
              <input type="text" value={notebookName} onChange={(e) => setNotebookName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') createNotebookAndAdd() }} placeholder={`新建本子并添加此${notebookTarget?.itemType === 'vocab' ? '词汇' : '句子'}`} autoFocus />
              <button type="button" onClick={createNotebookAndAdd} disabled={!notebookName.trim() || notebookCreating}><Icon name="plus" size={16} />{notebookCreating ? '创建中…' : '新建'}</button>
            </div>
            <div className="notebook-list">
              {notebooksLoading ? <div className="notebook-loading"><span className="notebook-spinner" /></div> : notebooks.length === 0 ? (
                <div className="notebook-empty"><Icon name="bookOpen" size={48} /><p>还没有本子</p><p>在上方输入名称创建第一个本子</p></div>
              ) : <>
                <p className="notebook-list-label">选择一个本子：</p>
                <div className="notebook-list-items">{notebooks.map((nb) => (
                  <button type="button" className="notebook-list-item" key={nb.id} disabled={notebookAddingId !== null} onClick={() => addToNotebook(nb)}>
                    <span><strong>{nb.name}</strong><small>{nb.sentenceCount} 句子 · {nb.vocabCount} 词汇</small></span>
                    {notebookAddingId === nb.id ? <span className="notebook-spinner" /> : <Icon name="chevronRight" size={18} />}
                  </button>
                ))}</div>
              </>}
            </div>
            {notebookMessage && <div className={`notebook-message ${notebookMessage.type}`}>{notebookMessage.text}</div>}
          </div>
        </div>
      )}

      {showNoteSheet && (
        <div className="note-overlay" onClick={closeNoteSheet}>
          <div className="note-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="note-sheet-header"><h3>字幕笔记</h3><button type="button" disabled={noteSaving} onClick={closeNoteSheet}>×</button></div>
            {noteCue && <div className="note-sheet-cue"><p>{noteCue.text}</p><p className="note-cue-cn">{noteCue.cn}</p></div>}
            <textarea className="note-textarea" placeholder="写下你的笔记..." value={noteContent} onChange={(e) => setNoteContent(e.target.value)} />
            <div className="note-sheet-actions">
              {noteTargetIndex !== null && notes[noteTargetIndex] && <button type="button" className="note-btn-delete" disabled={noteSaving} onClick={deleteNote}>删除</button>}
              <button type="button" className="note-btn-cancel" disabled={noteSaving} onClick={closeNoteSheet}>取消</button>
              <button type="button" className="note-btn-save" disabled={noteSaving || !noteContent.trim()} onClick={saveNote}>{noteSaving ? '保存中…' : '保存'}</button>
            </div>
          </div>
        </div>
      )}

      <DictCardModal
        open={dictModal.open} term={dictModal.term} data={dictModal.data} loading={dictModal.loading} error={dictModal.error}
        onClose={() => setDictModal((m) => ({ ...m, open: false }))} onPlayAudio={playWordAudio}
        onAddNotebook={(word) => openNotebookModal('vocab', word, video?.id)}
      />
    </div>
  )
}
