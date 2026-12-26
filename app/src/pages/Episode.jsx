import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import api, { isSoftOffline } from '../services/api'
import {
  MOBILE_MODE_MAP,
  MOBILE_PRIMARY_MODES,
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
import { createEpisodeRepo } from '../lib/episode-repo.js'
import { createPlaybackClock } from '../lib/playback-clock.js'
import { recordingStore } from '../lib/recording-store.js'
import { getStoredTheme, subscribeThemeChange } from '../lib/theme.js'
import { playWordAudio as playDictAudio } from '../lib/media-utils.js'
import {
  cancelOfflineDownload,
  deleteOfflineEpisode,
  formatBytes,
  getOfflineEpisodeData,
  getOfflineEpisodeStatus,
  isDeviceOffline,
  saveOfflineEpisodeData,
  startOfflineDownload,
  subscribeOfflineEvents,
  supportsOfflineCache,
} from '../lib/native.js'
import { Icon } from '../components/Icons.jsx'
import { PlayerIcon } from '../components/episode/EpisodeIcons.jsx'
import { CueProgressBar, PlayerProgressBar, PlayerToolbar } from '../components/episode/PlayerControls.jsx'
import { ActiveCueWords, ClozeCue, RecordingControls, TranscriptPanel } from '../components/episode/TranscriptPanel.jsx'
import DictationStudio from '../components/episode/DictationStudio.jsx'
import ShadowingStudio from '../components/episode/ShadowingStudio.jsx'
import EpisodeOverlays from '../components/episode/EpisodeModals.jsx'
import './Episode.css'

const HUES = ['purple', 'orange', 'blue', 'green']
const transcriptOf = (v) => (Array.isArray(v?.transcript) ? v.transcript : [])
const playableMediaUrlOf = (v) => v?.video_url || v?.audio_url || ''
const readStoredStudyMode = () => {
  const s = localStorage.getItem(PLAYER_STORAGE_KEYS.studyMode)
  return STUDY_MODES.some(({ id }) => id === s) ? s : 'dual'
}
const readStoredPlaybackRate = () => {
  const n = Number(localStorage.getItem(PLAYER_STORAGE_KEYS.playbackRate))
  return Number.isFinite(n) && n > 0 ? n : 1
}

function parseCues(transcript, vocab = []) {
  const matchers = vocab
    .map((item, idx) => ({
      item, raw: String(item.word || '').trim(), lower: String(item.word || '').trim().toLowerCase(),
      parts: String(item.word || '').trim().toLowerCase().split(/\s+/).filter(Boolean), hue: HUES[idx % 4],
    }))
    .filter((v) => v.parts.length > 0)
    .sort((a, b) => b.parts.length - a.parts.length || b.raw.length - a.raw.length)

  const byFirst = new Map()
  for (const v of matchers) {
    const first = v.parts[0]
    let bucket = byFirst.get(first)
    if (!bucket) { bucket = []; byFirst.set(first, bucket) }
    bucket.push(v)
  }

  return transcript.map((cue) => {
    const rawWords = String(cue.text || '').trim().split(/\s+/).filter(Boolean)
    const timed = Array.isArray(cue.words) ? cue.words : []
    const tokens = (rawWords.length ? rawWords : timed.map((w) => String(w.word || ''))).map((text, i) => {
      const clean = text.replace(/^[^A-Za-z0-9À-ž']+|[^A-Za-z0-9À-ž']+$/g, '')
      const t = timed[i]
      return { text, clean, lower: clean.toLowerCase(), start: Number(t?.start), end: Number(t?.end), hue: '', term: clean }
    })
    const matchedBadge = []
    const seenBadge = new Set()
    for (let i = 0; i < tokens.length; i++) {
      const candidates = byFirst.get(tokens[i].lower)
      if (!candidates) continue
      for (const v of candidates) {
        const plen = v.parts.length
        if (i + plen > tokens.length) continue
        let ok = true
        for (let o = 1; o < plen; o++) { if (tokens[i + o].lower !== v.parts[o]) { ok = false; break } }
        if (!ok) continue
        for (let k = i; k < i + plen; k++) {
          if (!tokens[k].hue) tokens[k].hue = v.hue
          if (tokens[k].term === tokens[k].clean) tokens[k].term = v.raw
        }
        if (matchedBadge.length < 3 && !seenBadge.has(v.item)) { seenBadge.add(v.item); matchedBadge.push(v.item) }
      }
    }
    if (matchedBadge.length < 3 && matchers.length > 0) {
      const cueLower = String(cue.text || '').toLowerCase()
      for (const v of matchers) {
        if (matchedBadge.length >= 3) break
        if (!seenBadge.has(v.item) && cueLower.includes(v.lower)) { seenBadge.add(v.item); matchedBadge.push(v.item) }
      }
    }
    return { tokens, badgeVocab: matchedBadge }
  })
}

export default function Episode({ demoMode = false, demoEpisode = 147 }) {
  const { episode } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const resolvedEpisode = demoMode ? demoEpisode : episode
  const navigate = useNavigate()
  const originState = useMemo(() => (
    location.state?.fromPath
      ? { fromLabel: location.state.fromLabel || '返回', fromPath: location.state.fromPath, hops: Number(location.state.hops || 0) }
      : null
  ), [location.state])
  const nextHopState = originState ? { ...originState, hops: originState.hops + 1 } : undefined
  const handleBackNav = useCallback(() => {
    if (originState) {
      if (originState.hops === 0 && window.history.state?.idx > 0) { navigate(-1); return }
      navigate(originState.fromPath)
      return
    }
    navigate('/')
  }, [navigate, originState])
  const repo = useMemo(() => createEpisodeRepo(demoMode), [demoMode])
  const clock = useMemo(() => createPlaybackClock(0), [])

  const [video, setVideo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [studyMode, setStudyMode] = useState(readStoredStudyMode)
  const shadowingMode = studyMode === 'shadowing'
  const [currentCueIndex, setCurrentCueIndex] = useState(0)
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
  const [subtitleFontSize, setSubtitleFontSize] = useState(initialPrefs.subtitleFontSize)
  const [showTranscript, setShowTranscript] = useState(initialPrefs.showTranscript)
  const [abPoints, setAbPoints] = useState([])
  const [selectedVocabIndex, setSelectedVocabIndex] = useState(null)
  const [vocabDetail, setVocabDetail] = useState(null)
  const [dictModal, setDictModal] = useState({ open: false, term: '', data: null, loading: false, error: '' })
  const [clipsModal, setClipsModal] = useState({ open: false, term: '' })
  const [showSettings, setShowSettings] = useState(false)
  const [showDownloadOptions, setShowDownloadOptions] = useState(false)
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
  const [nbModal, setNbModal] = useState({ open: false, target: null, list: [], loading: false, name: '', creating: false, addingId: null, message: null })
  const [recordingIndex, setRecordingIndex] = useState(null)
  const [recordingStartedAt, setRecordingStartedAt] = useState(0)
  const [recordingStream, setRecordingStream] = useState(null)
  const [recordingMetaMap, setRecordingMetaMap] = useState({})
  const [recordingError, setRecordingError] = useState('')
  const [recordedIndices, setRecordedIndices] = useState(() => new Set())
  const [playingRecordingIndex, setPlayingRecordingIndex] = useState(null)
  const [comparePhase, setComparePhase] = useState('idle')
  const [actionMessage, setActionMessage] = useState('')
  const [dictatedIndices, setDictatedIndices] = useState(() => new Set())
  const [themeMode, setThemeMode] = useState(getStoredTheme)
  const [mobilePlayerSize, setMobilePlayerSize] = useState({ width: null, height: null })
  const [controlsVisible, setControlsVisible] = useState(true)
  const offlineSupported = useMemo(() => supportsOfflineCache(), [])
  const [offlineStatus, setOfflineStatus] = useState({ status: 'none', progress: 0 })
  const [localMediaFailedUrl, setLocalMediaFailedUrl] = useState('')
  const pendingLocalSwitchRef = useRef(null)

  const mediaRef = useRef(null), hideControlsTimerRef = useRef(null), manualHideAtRef = useRef(0)
  const wordAudioRef = useRef(null), playerContainerRef = useRef(null), transcriptItemRefs = useRef(new Map())
  const previousTimeRef = useRef(0), pendingRestoreRef = useRef(null), abRangeRef = useRef(null), tempSliceRef = useRef(null)
  const lastSubtitleModeRef = useRef(MOBILE_PRIMARY_MODES.some((m) => m.id === studyMode) ? studyMode : 'dual')
  const isPlayingRef = useRef(false), currentCueIndexRef = useRef(0)
  const mediaRecorderRef = useRef(null), mediaStreamRef = useRef(null)
  const recordingBlobsRef = useRef({}), recordingAudioRef = useRef(null), recordingObjectUrlRef = useRef(null)
  const recordingMaxTimerRef = useRef(null), compareTimerRef = useRef(null), compareActiveRef = useRef(false)
  const recordingStartAtRef = useRef(0), onRecEndedRef = useRef(null)

  const transcript = useMemo(() => transcriptOf(video), [video])
  const parsedCues = useMemo(() => parseCues(transcript, video?.vocab), [transcript, video?.vocab])
  const currentCue = transcript[currentCueIndex] || null
  const noteCue = noteTargetIndex === null ? null : transcript[noteTargetIndex] || null
  const isFavorite = Boolean(sentenceFavoriteIds[String(currentCue?.id ?? currentCueIndex)])
  const abRange = abPoints.length === 2 ? abPoints : null
  abRangeRef.current = abRange
  isPlayingRef.current = isPlaying
  currentCueIndexRef.current = currentCueIndex

  useEffect(() => subscribeThemeChange(({ mode }) => setThemeMode(mode)), [])

  const stopComparePlayback = useCallback(() => {
    compareActiveRef.current = false
    if (compareTimerRef.current !== null) { window.clearTimeout(compareTimerRef.current); compareTimerRef.current = null }
    if (tempSliceRef.current?.isCompare) {
      tempSliceRef.current = null
      if (mediaRef.current) { mediaRef.current.pause(); mediaRef.current.playbackRate = playbackRate }
    }
    onRecEndedRef.current = null
    setComparePhase('idle')
  }, [playbackRate])

  const stopRecordingPlayback = useCallback(() => {
    onRecEndedRef.current = null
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

  const cancelPendingRestore = useCallback(() => { pendingRestoreRef.current = null }, [])

  const applyPendingSeek = useCallback((media) => {
    const pending = pendingRestoreRef.current
    if (!media || !pending || media.readyState < 1) return false
    const reqTime = Number(pending.time)
    if (!Number.isFinite(reqTime) || reqTime < 0) { pendingRestoreRef.current = null; return false }
    const maxT = Number.isFinite(media.duration) && media.duration > 0 ? Math.max(media.duration - 0.05, 0) : reqTime
    const target = Math.min(Math.max(reqTime, 0), maxT)
    if (Math.abs(media.currentTime - target) < 0.05) {
      pendingRestoreRef.current = null; previousTimeRef.current = media.currentTime
      clock.set(media.currentTime); setCurrentCueIndex(pending.index); return true
    }
    try {
      media.currentTime = target; previousTimeRef.current = target
      clock.set(target); setCurrentCueIndex(pending.index); return true
    } catch { return false }
  }, [clock])

  useEffect(() => {
    let active = true
    setLoading(true); setVideo(null); cancelPendingRestore()
    setCurrentCueIndex(0); clock.reset(0); setDuration(0); setIsPlaying(false); abRangeRef.current = null; setAbPoints([])
    setSentenceFavoriteIds({}); setIsVideoFavorite(false); setVideoFavoriteId(null); setIsVideoStudied(false)
    setIsInNotebook(false); setNbModal((m) => ({ ...m, open: false, target: null, message: null, name: '' }))
    setRecordingIndex(null); setRecordingStartedAt(0); setRecordingStream(null); setRecordingError(''); setComparePhase('idle'); previousTimeRef.current = 0
    const offlineData = offlineSupported && !demoMode ? getOfflineEpisodeData(resolvedEpisode) : null
    const offlineNow = isSoftOffline()
    if (offlineData) {
      setVideo(offlineData)
      setLoading(false)
      if (offlineNow) {
        setActionMessage('当前离线 · 正在播放本地缓存')
        window.setTimeout(() => setActionMessage(''), 1800)
        return () => { active = false }
      }
      // Online: refresh episode metadata silently in background without blocking local playback
      api.getVideoByEpisode(resolvedEpisode)
        .then((r) => {
          if (!active || !r?.success || !r.data) return
          if (r.data.episode) saveOfflineEpisodeData(r.data.episode, r.data, r.data.cover || '')
        })
        .catch(() => {})
      return () => { active = false }
    }
    if (offlineNow) {
      setLoading(false)
      return () => { active = false }
    }
    api.getVideoByEpisode(resolvedEpisode)
      .then((r) => {
        if (!active || !r?.success || !r.data) return
        setVideo(r.data)
        if (offlineSupported && !demoMode && r.data.episode) {
          const st = getOfflineEpisodeStatus(r.data.episode)
          if (st.status === 'cached' && (!st.hasEpisodeData || !st.localCoverUrl)) {
            saveOfflineEpisodeData(r.data.episode, r.data, r.data.cover || '')
          }
        }
      })
      .catch((err) => console.error('Failed to load video:', err))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [cancelPendingRestore, clock, demoMode, offlineSupported, resolvedEpisode])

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
    const mode = searchParams.get('mode'), itemType = searchParams.get('type'), rawIdx = searchParams.get('index')
    const idx = rawIdx !== null && rawIdx !== '' ? Number.parseInt(rawIdx, 10) : Number.NaN
    const hasExplicitMode = STUDY_MODES.some(({ id }) => id === mode)
    if (hasExplicitMode) setStudyMode(mode)
    if (itemType === 'vocab' && Number.isInteger(idx) && idx >= 0 && idx < (video.vocab?.length || 0)) {
      cancelPendingRestore(); setStudyMode('vocab'); setSelectedVocabIndex(idx); setVocabDetail(video.vocab[idx]); return
    }
    const targetIdx = (itemType === 'sentence' && Number.isInteger(idx) && idx >= 0 && idx < transcript.length)
      ? idx
      : (() => {
        const stored = Number.parseInt(localStorage.getItem(PLAYER_STORAGE_KEYS.lastSentencePrefix + video.id) || '', 10)
        return stored > 0 && stored < transcript.length ? stored : -1
      })()
    if (targetIdx >= 0) {
      const explicit = itemType === 'sentence' && targetIdx === idx
      if (explicit) {
        if (!hasExplicitMode) setStudyMode((cur) => (cur === 'vocab' ? (lastSubtitleModeRef.current || 'dual') : cur))
        setShowTranscript(true)
      }
      const targetTime = Number(transcript[targetIdx]?.start) || 0
      pendingRestoreRef.current = { videoId: String(video.id), index: targetIdx, time: targetTime, explicit }
      previousTimeRef.current = targetTime; setCurrentCueIndex(targetIdx); clock.set(targetTime)
      applyPendingSeek(mediaRef.current)
    } else {
      pendingRestoreRef.current = null
    }
  }, [applyPendingSeek, cancelPendingRestore, clock, searchParams, transcript, video])

  useEffect(() => {
    if (demoMode || !video?.nextVideo?.episode) return undefined
    const nextEp = video.nextVideo.episode
    const run = () => { api.getVideoByEpisode(nextEp).catch(() => {}) }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 2500 })
      return () => window.cancelIdleCallback?.(id)
    }
    const t = window.setTimeout(run, 1200)
    return () => window.clearTimeout(t)
  }, [demoMode, video?.nextVideo?.episode])

  useEffect(() => {
    if (!video?.id) return undefined
    let cancelled = false
    repo.loadMeta(video.id).then((m) => {
      if (cancelled) return
      setSentenceFavoriteIds(m.sentenceFavoriteIds); setVocabFavoriteIds(m.vocabFavoriteIds)
      setIsVideoFavorite(m.isVideoFavorite); setVideoFavoriteId(m.videoFavoriteId)
      setIsVideoStudied(m.isVideoStudied); setNotes(m.notes)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [repo, video?.id])

  useEffect(() => {
    if (demoMode || !video?.id) return undefined
    const timer = window.setTimeout(() => { repo.saveProgress(video.id, currentCueIndex).catch(() => {}) }, 800)
    return () => window.clearTimeout(timer)
  }, [demoMode, repo, video?.id, currentCueIndex])

  useEffect(() => {
    if (!video?.id) { setDictatedIndices(new Set()); return }
    try { const s = JSON.parse(localStorage.getItem('dictationStatus_' + video.id) || '[]'); setDictatedIndices(new Set(Array.isArray(s) ? s : [])) }
    catch { setDictatedIndices(new Set()) }
  }, [video?.id])

  useEffect(() => {
    if (!video?.id) { setRecordedIndices(new Set()); setRecordingMetaMap({}); recordingBlobsRef.current = {}; return undefined }
    let cancelled = false
    recordingStore.getIndicesForVideo(video.id).then(async (indices) => {
      if (cancelled) return
      setRecordedIndices(new Set(indices))
      const blobs = {}, metas = {}
      await Promise.all(indices.map(async (i) => {
        const entry = await recordingStore.getEntry(video.id, i)
        if (entry?.blob) {
          blobs[i] = entry.blob
          metas[i] = { duration: entry.duration, updatedAt: entry.updatedAt }
        }
      }))
      if (!cancelled) { recordingBlobsRef.current = blobs; setRecordingMetaMap(metas) }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [video?.id])

  useEffect(() => () => {
    if (recordingMaxTimerRef.current !== null) window.clearTimeout(recordingMaxTimerRef.current)
    if (compareTimerRef.current !== null) window.clearTimeout(compareTimerRef.current)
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
    if (!dictModal.open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setDictModal((m) => ({ ...m, open: false })) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dictModal.open])

  const showActionMessage = useCallback((msg) => { setActionMessage(msg); window.setTimeout(() => setActionMessage(''), 1800) }, [])
  const clearAbLoop = useCallback(() => { abRangeRef.current = null; setAbPoints([]) }, [])

  const seekToCue = useCallback((index, autoplay = false) => {
    const nextIdx = Math.min(Math.max(index, 0), Math.max(transcript.length - 1, 0))
    const cue = transcript[nextIdx]
    if (!cue || !mediaRef.current) return
    stopComparePlayback()
    stopRecordingPlayback()
    if (mediaRecorderRef.current?.state === 'recording') {
      if (recordingMaxTimerRef.current !== null) { window.clearTimeout(recordingMaxTimerRef.current); recordingMaxTimerRef.current = null }
      mediaRecorderRef.current.stop()
      setRecordingIndex(null); setRecordingStartedAt(0); setRecordingStream(null)
    }
    setRecordingError('')
    const curAb = abRangeRef.current
    if (curAb && (cue.start < curAb[0] - 0.1 || cue.start >= curAb[1] - 0.05)) { abRangeRef.current = null; setAbPoints([]) }
    cancelPendingRestore()
    mediaRef.current.currentTime = cue.start; previousTimeRef.current = cue.start
    clock.set(cue.start); setCurrentCueIndex(nextIdx)
    if (autoplay) mediaRef.current.play().catch(() => {})
  }, [cancelPendingRestore, clock, stopComparePlayback, stopRecordingPlayback, transcript])

  const handleSelectCue = useCallback((idx) => seekToCue(idx, isPlayingRef.current), [seekToCue])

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

  const remoteMediaUrl = playableMediaUrlOf(video)
  const syncedOfflineStatus = useMemo(() => {
    if (!offlineSupported || demoMode || !video?.episode) return { status: 'none', progress: 0 }
    const ep = Number(video.episode)
    if (Number(offlineStatus?.episode) === ep) return offlineStatus
    return getOfflineEpisodeStatus(ep)
  }, [demoMode, offlineStatus, offlineSupported, video?.episode])

  const candidateLocalMediaUrl = useMemo(() => {
    if (!offlineSupported || demoMode || !video?.episode) return ''
    if (syncedOfflineStatus?.status !== 'cached' || !syncedOfflineStatus.localUrl) return ''
    if (!isSoftOffline() && syncedOfflineStatus.videoUrl && remoteMediaUrl && syncedOfflineStatus.videoUrl !== remoteMediaUrl) return ''
    return syncedOfflineStatus.localUrl
  }, [demoMode, offlineSupported, remoteMediaUrl, syncedOfflineStatus, video?.episode])

  const activeLocalMediaUrl = candidateLocalMediaUrl && candidateLocalMediaUrl !== localMediaFailedUrl ? candidateLocalMediaUrl : ''
  const activeMediaSrc = activeLocalMediaUrl || remoteMediaUrl

  const applyPendingLocalSwitch = useCallback((media) => {
    const pending = pendingLocalSwitchRef.current
    if (!media || !pending || media.readyState < 1) return
    pendingLocalSwitchRef.current = null
    const maxT = Number.isFinite(media.duration) && media.duration > 0 ? Math.max(media.duration - 0.05, 0) : pending.time
    const target = Math.min(Math.max(Number(pending.time) || 0, 0), maxT)
    if (target > 0.05 && Math.abs(media.currentTime - target) >= 0.05) {
      try { media.currentTime = target; previousTimeRef.current = target; clock.set(target) } catch {}
    }
    if (pending.play) {
      media.play?.()?.catch(() => {})
    }
  }, [clock])

  useEffect(() => {
    setLocalMediaFailedUrl('')
    pendingLocalSwitchRef.current = null
    if (!offlineSupported || demoMode || !video?.episode) { setOfflineStatus({ status: 'none', progress: 0 }); return undefined }
    const ep = Number(video.episode), cur = getOfflineEpisodeStatus(ep)
    setOfflineStatus(cur)
    return subscribeOfflineEvents((evt) => {
      if (evt.status === 'cleared') { setOfflineStatus({ episode: ep, status: 'none', progress: 0 }); setLocalMediaFailedUrl(''); return }
      if (Number(evt.episode) !== ep) return
      if (evt.status === 'cached' && evt.localUrl) {
        setLocalMediaFailedUrl('')
        const media = mediaRef.current
        if (media && !media.ended && (!media.paused || (media.currentTime || 0) >= 0.1)) {
          pendingLocalSwitchRef.current = { time: media.currentTime || 0, play: !media.paused }
        }
        setOfflineStatus(evt)
        showActionMessage(`第 ${ep} 期已缓存（${formatBytes(evt.sizeBytes)}），已切至本地播放`)
        return
      }
      setOfflineStatus(evt)
      if (evt.status === 'error') showActionMessage(evt.message || '离线缓存失败，请重试')
    })
  }, [demoMode, offlineSupported, showActionMessage, video?.episode])

  const handleOfflineCacheAction = useCallback(() => {
    if (!offlineSupported || demoMode || !video?.episode) return
    const ep = Number(video.episode)
    if (syncedOfflineStatus.status === 'downloading') { cancelOfflineDownload(ep); showActionMessage('已取消缓存'); return }
    if (syncedOfflineStatus.status === 'cached') { setShowSettings(true); return }
    const videoUrl = playableMediaUrlOf(video)
    if (!videoUrl) return showActionMessage('暂无可缓存的视频地址')
    const started = startOfflineDownload({
      episode: ep,
      title: video.title || '',
      cover: video.cover || '',
      videoUrl,
      duration: video.duration || '',
      category: video.category || '',
      accent: video.accent || '',
      level: Number(video.level || video.difficulty || 0),
      episodeData: video,
    })
    setOfflineStatus(started)
    if (started.status === 'downloading') showActionMessage('开始缓存本集视频…')
    else if (started.status === 'error') showActionMessage(started.message || '启动缓存失败')
  }, [demoMode, offlineSupported, showActionMessage, syncedOfflineStatus.status, video])

  const handleDeleteOfflineCache = useCallback(() => {
    if (!offlineSupported || !video?.episode) return
    deleteOfflineEpisode(Number(video.episode))
    setOfflineStatus({ episode: Number(video.episode), status: 'none', progress: 0 })
    setLocalMediaFailedUrl(''); pendingLocalSwitchRef.current = null
    showActionMessage('已删除本集本地缓存')
  }, [offlineSupported, showActionMessage, video?.episode])

  const clearHideControlsTimer = useCallback(() => {
    if (hideControlsTimerRef.current !== null) { window.clearTimeout(hideControlsTimerRef.current); hideControlsTimerRef.current = null }
  }, [])
  const scheduleHideControls = useCallback((delayMs = 3000) => {
    clearHideControlsTimer()
    hideControlsTimerRef.current = window.setTimeout(() => { hideControlsTimerRef.current = null; setControlsVisible(false) }, delayMs)
  }, [clearHideControlsTimer])
  const revealControls = useCallback((autoHide = true, delayMs = 3000) => {
    setControlsVisible(true)
    if (autoHide && isPlayingRef.current) scheduleHideControls(delayMs)
    else clearHideControlsTimer()
  }, [clearHideControlsTimer, scheduleHideControls])
  const hideControlsNow = useCallback(() => { clearHideControlsTimer(); manualHideAtRef.current = Date.now(); setControlsVisible(false) }, [clearHideControlsTimer])

  useEffect(() => {
    if (isPlaying && !showSettings) scheduleHideControls(3000)
    else { clearHideControlsTimer(); setControlsVisible(true) }
    return clearHideControlsTimer
  }, [clearHideControlsTimer, isPlaying, scheduleHideControls, showSettings])

  const togglePlay = useCallback(() => { const m = mediaRef.current; if (m) { if (m.paused) playMedia(m); else m.pause() } }, [playMedia])
  const handleVideoSurfaceClick = useCallback(() => {
    if (!isPlayingRef.current) { togglePlay(); return }
    if (controlsVisible) hideControlsNow()
    else revealControls(true, 3000)
  }, [controlsVisible, hideControlsNow, revealControls, togglePlay])

  const toggleVideoLoop = useCallback(() => setVideoLoop((c) => { if (!c) setAutoNext(false); return !c }), [])
  const toggleAutoNext = useCallback(() => setAutoNext((c) => { if (!c) setVideoLoop(false); return !c }), [])
  const toggleSingleLoop = useCallback(() => setSingleLoop((c) => { if (!c) { setPauseAtEnd(false); clearAbLoop() } return !c }), [clearAbLoop])
  const togglePauseAtEnd = useCallback(() => setPauseAtEnd((c) => { if (!c) { setSingleLoop(false); clearAbLoop() } return !c }), [clearAbLoop])
  const playCurrentCue = useCallback(() => seekToCue(currentCueIndexRef.current, true), [seekToCue])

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
      const resId = await repo.toggleFavorite(video.id, itemType, itemId, favId)
      setMap((c) => { if (resId) return { ...c, [itemId]: resId }; const copy = { ...c }; delete copy[itemId]; return copy })
      showActionMessage(next ? label : '已取消收藏')
    } catch { setMap((c) => ({ ...c, [itemId]: favId || false })); showActionMessage('收藏操作失败') }
  }, [repo, showActionMessage, video?.id])

  const toggleFavorite = useCallback((cue, idx) => {
    const targetIdx = idx ?? currentCueIndexRef.current
    const targetCue = cue ?? transcript[targetIdx]
    if (idx !== undefined) setCurrentCueIndex(idx)
    return toggleItemFav('sentence', String(targetCue?.id ?? targetIdx), sentenceFavoriteIds, setSentenceFavoriteIds, '已收藏句子')
  }, [sentenceFavoriteIds, toggleItemFav, transcript])

  const toggleVocabFavorite = useCallback((item, idx) =>
    item && toggleItemFav('vocab', String(item.id ?? item.word ?? idx), vocabFavoriteIds, setVocabFavoriteIds, '已收藏词汇'),
    [toggleItemFav, vocabFavoriteIds])

  const toggleVideoFavorite = useCallback(async () => {
    if (!video?.id) return
    const next = !isVideoFavorite; setIsVideoFavorite(next)
    try {
      const resId = await repo.toggleFavorite(video.id, 'video', video.id, isVideoFavorite ? (videoFavoriteId || true) : null)
      setVideoFavoriteId(resId && resId !== true ? resId : null)
      showActionMessage(next ? '已收藏视频' : '已取消收藏')
    } catch { setIsVideoFavorite(!next); showActionMessage('收藏操作失败') }
  }, [isVideoFavorite, repo, showActionMessage, video?.id, videoFavoriteId])

  const toggleVideoStudied = useCallback(async () => {
    if (!video?.id || videoProgressPending) return
    const next = !isVideoStudied; setIsVideoStudied(next); setVideoProgressPending(true)
    try { await repo.saveProgress(video.id, currentCueIndexRef.current, next); showActionMessage(next ? '已标记为已学' : '已取消已学标记') }
    catch { setIsVideoStudied(!next); showActionMessage('标记操作失败') }
    finally { setVideoProgressPending(false) }
  }, [isVideoStudied, repo, showActionMessage, video?.id, videoProgressPending])

  const closeNotebookModal = useCallback(() => setNbModal((m) => ({ ...m, open: false, target: null, message: null, name: '', addingId: null })), [])
  const openNotebookModal = useCallback(async (itemType, itemId, videoId = video?.id) => {
    if (itemId == null || itemId === '' || videoId == null || videoId === '') return showActionMessage('字幕数据加载中，请稍后再试')
    setNbModal({ open: true, target: { itemType, itemId: String(itemId), videoId }, list: [], loading: true, name: '', creating: false, addingId: null, message: null })
    try { const list = await repo.getNotebooks(); setNbModal((m) => ({ ...m, list, loading: false })) }
    catch { setNbModal((m) => ({ ...m, list: [], loading: false, message: { type: 'error', text: '加载本子列表失败，请重试' } })) }
  }, [repo, showActionMessage, video?.id])

  const openSentenceNotebook = useCallback((cue, idx) => { setCurrentCueIndex(idx); openNotebookModal('sentence', cue?.id || idx, video?.id) }, [openNotebookModal, video?.id])
  const openVocabNotebook = useCallback((type, id) => openNotebookModal(type, id, video?.id), [openNotebookModal, video?.id])

  const finishNotebookAction = useCallback((msg) => {
    setIsInNotebook(true); setNbModal((m) => ({ ...m, message: { type: 'success', text: msg } })); showActionMessage(msg); window.setTimeout(closeNotebookModal, 1000)
  }, [closeNotebookModal, showActionMessage])

  const addToNotebook = useCallback(async (nb) => {
    if (!nbModal.target || nbModal.addingId) return
    setNbModal((m) => ({ ...m, addingId: nb.id, message: null }))
    try {
      const r = await repo.addNotebookItem(nb.id, nbModal.target.itemType, nbModal.target.itemId, nbModal.target.videoId)
      if (!r) throw new Error('empty')
      finishNotebookAction(`已加入本子：${nb.name}`)
    } catch { setNbModal((m) => ({ ...m, message: { type: 'error', text: '添加失败，请重试' } })) }
    finally { setNbModal((m) => ({ ...m, addingId: null })) }
  }, [finishNotebookAction, nbModal.addingId, nbModal.target, repo])

  const createNotebookAndAdd = useCallback(async () => {
    const name = nbModal.name.trim()
    if (!nbModal.target || !name || nbModal.creating) return
    setNbModal((m) => ({ ...m, creating: true, message: null }))
    try {
      const nb = await repo.createNotebook(name)
      if (!nb?.id) throw new Error('empty')
      const added = await repo.addNotebookItem(nb.id, nbModal.target.itemType, nbModal.target.itemId, nbModal.target.videoId)
      if (!added) throw new Error('empty')
      setNbModal((m) => ({ ...m, list: [nb, ...m.list], name: '' }))
      finishNotebookAction(`已创建并加入本子：${nb.name || name}`)
    } catch { setNbModal((m) => ({ ...m, message: { type: 'error', text: '创建本子失败，请重试' } })) }
    finally { setNbModal((m) => ({ ...m, creating: false })) }
  }, [finishNotebookAction, nbModal.creating, nbModal.name, nbModal.target, repo])

  const toggleRecording = useCallback(async (idx) => {
    const index = idx ?? currentCueIndexRef.current
    if (!video?.id || !Number.isInteger(index)) return
    if (idx !== undefined && idx !== currentCueIndexRef.current) setCurrentCueIndex(idx)
    stopComparePlayback()
    stopRecordingPlayback()
    setRecordingError('')
    if (recordingIndex === index) {
      if (recordingMaxTimerRef.current !== null) { window.clearTimeout(recordingMaxTimerRef.current); recordingMaxTimerRef.current = null }
      if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop()
      setRecordingIndex(null); setRecordingStartedAt(0); setRecordingStream(null)
      showActionMessage('已停止录音 · 仅存本机')
      return
    }
    if (mediaRecorderRef.current?.state === 'recording') {
      if (recordingMaxTimerRef.current !== null) { window.clearTimeout(recordingMaxTimerRef.current); recordingMaxTimerRef.current = null }
      mediaRecorderRef.current.stop()
    }
    tempSliceRef.current = null
    if (mediaRef.current && !mediaRef.current.paused) mediaRef.current.pause()
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      const msg = window.isSecureContext
        ? '当前浏览器不支持本地录音功能，请尝试升级浏览器'
        : '本地录音需要 HTTPS 安全连接（或 localhost / 原生 App）'
      setRecordingError(msg); showActionMessage(msg); return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      mediaStreamRef.current = stream
      setRecordingStream(stream)
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      const chunks = [], recVid = video.id, startAt = Date.now()
      recordingStartAtRef.current = startAt
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = async () => {
        if (recordingMaxTimerRef.current !== null) { window.clearTimeout(recordingMaxTimerRef.current); recordingMaxTimerRef.current = null }
        stream.getTracks().forEach((t) => t.stop())
        if (mediaStreamRef.current === stream) { mediaStreamRef.current = null; setRecordingStream(null) }
        setRecordingIndex(null); setRecordingStartedAt(0)
        if (!chunks.length) { setRecordingError('未采集到有效音频，请检查麦克风后重试'); return }
        const recType = recorder.mimeType || mimeType || 'audio/webm'
        const blob = new Blob(chunks, { type: recType })
        const recDur = Math.max(0.1, (Date.now() - startAt) / 1000)
        try {
          recordingBlobsRef.current[index] = blob
          await recordingStore.save(recVid, index, blob, { duration: recDur, updatedAt: Date.now() })
          setRecordedIndices((c) => new Set([...c, index]))
          setRecordingMetaMap((m) => ({ ...m, [index]: { duration: recDur, updatedAt: Date.now() } }))
        } catch {
          setRecordingError('本机存储空间不足或 IndexedDB 不可用，录音保存失败')
          showActionMessage('录音保存失败')
        }
      }
      setRecordingIndex(index); setRecordingStartedAt(startAt); recorder.start(200)
      recordingMaxTimerRef.current = window.setTimeout(() => {
        if (mediaRecorderRef.current === recorder && recorder.state === 'recording') {
          recorder.stop()
          showActionMessage('已达单句 30 秒上限，自动停止并保存')
        }
      }, 30000)
    } catch (err) {
      setRecordingIndex(null); setRecordingStartedAt(0); setRecordingStream(null)
      const name = err?.name || ''
      const msg = (name === 'NotAllowedError' || name === 'PermissionDeniedError')
        ? '麦克风权限未开启，请在系统或浏览器设置中允许后重试'
        : (name === 'NotFoundError' || name === 'DevicesNotFoundError')
          ? '未检测到可用麦克风设备'
          : '无法启动录音，请检查麦克风设备或稍后重试'
      setRecordingError(msg); showActionMessage(msg)
    }
  }, [recordingIndex, showActionMessage, stopComparePlayback, stopRecordingPlayback, video?.id])

  const playRecording = useCallback(async (index, { onEnded } = {}) => {
    if (!video?.id || !Number.isInteger(index)) { onEnded?.(); return }
    if (!onEnded && playingRecordingIndex === index) { stopComparePlayback(); stopRecordingPlayback(); return }
    if (!onEnded) stopComparePlayback()
    stopRecordingPlayback()
    try {
      const entry = recordingBlobsRef.current[index]
        ? { blob: recordingBlobsRef.current[index], duration: recordingMetaMap[index]?.duration }
        : await recordingStore.getEntry(video.id, index)
      if (!entry?.blob) {
        setRecordedIndices((c) => { const n = new Set(c); n.delete(index); return n })
        showActionMessage('录音不存在'); onEnded?.(); return
      }
      recordingBlobsRef.current[index] = entry.blob
      const url = URL.createObjectURL(entry.blob), audio = new Audio(url)
      recordingObjectUrlRef.current = url; recordingAudioRef.current = audio
      onRecEndedRef.current = onEnded || null
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0 && !recordingMetaMap[index]?.duration) {
          setRecordingMetaMap((m) => ({ ...m, [index]: { ...(m[index] || {}), duration: audio.duration } }))
        }
      }
      const release = () => {
        if (recordingAudioRef.current !== audio) return
        const cb = onRecEndedRef.current
        onRecEndedRef.current = null
        recordingAudioRef.current = null
        if (recordingObjectUrlRef.current === url) { URL.revokeObjectURL(url); recordingObjectUrlRef.current = null }
        setPlayingRecordingIndex(null)
        cb?.()
      }
      audio.onended = release; audio.onerror = release
      await audio.play(); setPlayingRecordingIndex(index)
    } catch {
      const cb = onRecEndedRef.current
      stopRecordingPlayback(); showActionMessage('录音播放失败'); cb?.()
    }
  }, [playingRecordingIndex, recordingMetaMap, showActionMessage, stopComparePlayback, stopRecordingPlayback, video?.id])

  const startComparePlayback = useCallback((index, { rate } = {}) => {
    const cue = transcript[index], m = mediaRef.current
    if (!cue || !m || !recordedIndices.has(index)) return
    stopComparePlayback()
    stopRecordingPlayback()
    compareActiveRef.current = true
    setComparePhase('original')
    const startSec = Number(cue.start) || 0
    const endSec = Number(cue.end) > startSec ? Number(cue.end) : startSec + 0.5
    const playRate = Number.isFinite(rate) && rate > 0 ? rate : playbackRate
    tempSliceRef.current = {
      end: endSec,
      restoreRate: playbackRate,
      isCompare: true,
      onDone: () => {
        if (!compareActiveRef.current) return
        setComparePhase('gap')
        compareTimerRef.current = window.setTimeout(() => {
          compareTimerRef.current = null
          if (!compareActiveRef.current) return
          setComparePhase('mine')
          playRecording(index, {
            onEnded: () => {
              compareActiveRef.current = false
              setComparePhase('idle')
            },
          })
        }, 350)
      },
    }
    m.playbackRate = playRate
    m.currentTime = startSec
    previousTimeRef.current = startSec
    clock.set(startSec)
    m.play().catch(() => { stopComparePlayback() })
  }, [clock, playRecording, playbackRate, recordedIndices, stopComparePlayback, stopRecordingPlayback, transcript])

  const deleteRecording = useCallback(async (index) => {
    if (!video?.id || !Number.isInteger(index)) return
    stopComparePlayback()
    if (playingRecordingIndex === index) stopRecordingPlayback()
    try {
      await recordingStore.delete(video.id, index); delete recordingBlobsRef.current[index]
      setRecordedIndices((c) => { const n = new Set(c); n.delete(index); return n })
      setRecordingMetaMap((m) => { const n = { ...m }; delete n[index]; return n })
      showActionMessage('录音已删除')
    } catch { showActionMessage('录音删除失败') }
  }, [playingRecordingIndex, showActionMessage, stopComparePlayback, stopRecordingPlayback, video?.id])

  const openNoteSheet = useCallback((idx) => {
    const target = idx ?? currentCueIndexRef.current
    if (demoMode) return showActionMessage('请登录后使用笔记功能')
    setCurrentCueIndex(target); setNoteTargetIndex(target); setNoteContent(notes[target] || ''); setShowNoteSheet(true)
  }, [demoMode, notes, showActionMessage])
  const closeNoteSheet = useCallback(() => { if (!noteSaving) { setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('') } }, [noteSaving])
  const saveNote = useCallback(async () => {
    const content = noteContent.trim()
    if (!video?.id || noteTargetIndex === null || noteSaving || !content) return
    setNoteSaving(true)
    try { await repo.saveNote(video.id, noteTargetIndex, content); setNotes((c) => ({ ...c, [noteTargetIndex]: content })); showActionMessage('笔记已保存'); setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('') }
    catch { showActionMessage('笔记保存失败') } finally { setNoteSaving(false) }
  }, [noteContent, noteSaving, noteTargetIndex, repo, showActionMessage, video?.id])
  const deleteNote = useCallback(async () => {
    if (!video?.id || noteTargetIndex === null || noteSaving) return
    setNoteSaving(true)
    try { await repo.deleteNote(video.id, noteTargetIndex); setNotes((c) => { const n = { ...c }; delete n[noteTargetIndex]; return n }); showActionMessage('笔记已删除'); setShowNoteSheet(false); setNoteTargetIndex(null); setNoteContent('') }
    catch { showActionMessage('笔记删除失败') } finally { setNoteSaving(false) }
  }, [noteSaving, noteTargetIndex, repo, showActionMessage, video?.id])

  const markCueDictated = useCallback((idx) => {
    setDictatedIndices((prev) => {
      if (prev.has(idx)) return prev
      const next = new Set([...prev, idx])
      if (video?.id) localStorage.setItem('dictationStatus_' + video.id, JSON.stringify([...next]))
      const t = new Date(), k = `bb_dict_today_${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`
      localStorage.setItem(k, String((Number.parseInt(localStorage.getItem(k) || '0', 10) || 0) + 1))
      return next
    })
  }, [video?.id])

  const toggleShadowCuePlay = useCallback((rate) => {
    const cue = transcript[currentCueIndexRef.current], m = mediaRef.current
    if (!cue || !m) return
    stopComparePlayback()
    stopRecordingPlayback()
    if (!m.paused) {
      tempSliceRef.current = null
      m.pause()
      m.playbackRate = playbackRate
      return
    }
    const startSec = Number(cue.start) || 0
    const endSec = Number(cue.end) > startSec ? Number(cue.end) : startSec + 0.5
    const useRate = Number.isFinite(rate) && rate > 0 ? rate : playbackRate
    tempSliceRef.current = { end: endSec, restoreRate: playbackRate }
    m.playbackRate = useRate
    m.currentTime = startSec
    previousTimeRef.current = startSec
    clock.set(startSec)
    m.play().catch(() => {})
  }, [clock, playbackRate, stopComparePlayback, stopRecordingPlayback, transcript])

  const moveShadowCue = useCallback((dir, rate) => {
    const next = adjacentCueIndex(currentCueIndexRef.current, dir, transcript.length)
    if (next < 0) return
    const cue = transcript[next], m = mediaRef.current
    seekToCue(next, false)
    if (!cue || !m) return
    const startSec = Number(cue.start) || 0
    const endSec = Number(cue.end) > startSec ? Number(cue.end) : startSec + 0.5
    const useRate = Number.isFinite(rate) && rate > 0 ? rate : playbackRate
    tempSliceRef.current = { end: endSec, restoreRate: playbackRate }
    m.playbackRate = useRate
    m.currentTime = startSec
    previousTimeRef.current = startSec
    clock.set(startSec)
    m.play().catch(() => {})
  }, [clock, playbackRate, seekToCue, transcript])

  const playCurrentCueSlow = useCallback(() => {
    const cue = transcript[currentCueIndexRef.current], m = mediaRef.current
    if (!cue || !m) return
    stopComparePlayback()
    stopRecordingPlayback()
    tempSliceRef.current = { end: (Number(cue.end) || 0) + 0.12, restoreRate: playbackRate }
    m.playbackRate = 0.75
    m.currentTime = Number(cue.start) || 0
    previousTimeRef.current = m.currentTime
    clock.set(m.currentTime)
    m.play().catch(() => {})
  }, [clock, playbackRate, stopComparePlayback, stopRecordingPlayback, transcript])

  const playWordSlice = useCallback((startSec, endSec, word) => {
    const m = mediaRef.current
    const s = Number(startSec), e = Number(endSec)
    if (m && Number.isFinite(s) && Number.isFinite(e) && e > s) {
      const sliceStart = Math.max(0, s - 0.08)
      tempSliceRef.current = { end: e + 0.14, restoreRate: playbackRate }
      m.playbackRate = 0.75
      m.currentTime = sliceStart
      previousTimeRef.current = sliceStart
      clock.set(sliceStart)
      m.play().catch(() => {})
      return
    }
    if (word) playDictAudio(word, wordAudioRef, 'us')
  }, [clock, playbackRate])

  const vocabWordSet = useMemo(() => {
    const set = new Set()
    for (const item of (video?.vocab || [])) {
      const w = String(item?.word || '').trim().toLowerCase()
      if (!w) continue
      w.split(/\s+/).forEach((part) => {
        const clean = part.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
        if (clean.length >= 3) set.add(clean)
      })
    }
    return set
  }, [video?.vocab])

  const openDictationAt = useCallback((idx) => { setCurrentCueIndex(idx); setStudyMode('dictation') }, [])
  const selectPlaybackRate = useCallback((rate) => {
    setPlaybackRate(rate)
    if (mediaRef.current) mediaRef.current.playbackRate = rate
    localStorage.setItem(PLAYER_STORAGE_KEYS.playbackRate, String(rate))
    setShowSpeedMenu(false)
  }, [])
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) { await (document.exitFullscreen?.() || document.webkitExitFullscreen?.()); return }
      const c = playerContainerRef.current
      if (c?.requestFullscreen) await c.requestFullscreen()
      else if (c?.webkitRequestFullscreen) c.webkitRequestFullscreen()
      else mediaRef.current?.webkitEnterFullscreen?.()
    } catch {}
  }, [])

  const markAbPoint = useCallback(() => {
    const m = mediaRef.current, now = Number.isFinite(m?.currentTime) ? m.currentTime : clock.get()
    if (!Number.isFinite(now)) return
    if (abPoints.length >= 2) { clearAbLoop(); return }
    if (abPoints.length === 0) { setAbPoints([now]); return }
    const a = abPoints[0]
    if (Math.abs(now - a) < 0.25) { clearAbLoop(); return }
    const range = a < now ? [a, now] : [now, a]
    abRangeRef.current = range; setSingleLoop(false); setPauseAtEnd(false); setAbPoints(range)
    if (m) {
      m.currentTime = range[0]; previousTimeRef.current = range[0]; clock.set(range[0])
      setCurrentCueIndex(findActiveCueIndex(transcript, range[0]))
      if (m.paused) m.play().catch(() => {})
    }
  }, [abPoints, clearAbLoop, clock, transcript])

  const toggleIntensiveMode = useCallback(() => {
    stopComparePlayback(); setShowTranscript(true); setSelectedVocabIndex(null); setVocabDetail(null)
    setStudyMode((cur) => (cur === 'intensive' ? (lastSubtitleModeRef.current || 'dual') : 'intensive'))
  }, [stopComparePlayback])
  const moveCue = useCallback((dir) => {
    const next = adjacentCueIndex(currentCueIndexRef.current, dir, transcript.length)
    if (next >= 0) seekToCue(next, true)
  }, [seekToCue, transcript.length])

  const handleTimeUpdate = useCallback(() => {
    const m = mediaRef.current
    if (!m || !transcript.length) return
    const pending = pendingRestoreRef.current
    if (pending) {
      if (Math.abs(m.currentTime - pending.time) > 0.35) { if (m.readyState >= 1 && !m.seeking) applyPendingSeek(m); return }
      pendingRestoreRef.current = null
    }
    const time = m.currentTime, idx = currentCueIndexRef.current, cue = transcript[idx]
    const slice = tempSliceRef.current
    if (slice) {
      clock.set(time)
      if (time >= slice.end) {
        const doneCb = slice.onDone
        tempSliceRef.current = null
        m.pause()
        m.playbackRate = slice.restoreRate ?? playbackRate
        doneCb?.()
      }
      previousTimeRef.current = time
      return
    }
    const loopTarget = resolveLoopTarget({ currentTime: time, cue, singleLoop, abRange: abRangeRef.current })
    if (loopTarget !== null) {
      m.currentTime = loopTarget; previousTimeRef.current = loopTarget; clock.set(loopTarget)
      setCurrentCueIndex(findActiveCueIndex(transcript, loopTarget)); return
    }
    if ((pauseAtEnd || studyMode === 'dictation' || studyMode === 'shadowing') && cue && shouldPauseAtCueEnd({ previousTime: previousTimeRef.current, currentTime: time, cueEnd: cue.end })) {
      m.pause(); m.currentTime = cue.end; clock.set(cue.end); previousTimeRef.current = cue.end; return
    }
    clock.set(time)
    const nextIdx = findActiveCueIndex(transcript, time, idx)
    if (nextIdx !== idx) setCurrentCueIndex(nextIdx)
    previousTimeRef.current = time
  }, [applyPendingSeek, clock, pauseAtEnd, playbackRate, singleLoop, studyMode, transcript])

  const handleSeeked = useCallback((e) => {
    const time = e.currentTarget.currentTime, pending = pendingRestoreRef.current
    if (pending) {
      pendingRestoreRef.current = null
      if (Math.abs(time - pending.time) < 0.35 && pending.index >= 0 && pending.index < transcript.length) {
        previousTimeRef.current = time; clock.set(time); setCurrentCueIndex(pending.index); return
      }
    }
    const idx = findActiveCueIndex(transcript, time)
    previousTimeRef.current = time; clock.set(time)
    if (idx >= 0) setCurrentCueIndex(idx)
  }, [clock, transcript])

  const handleSeekPct = useCallback((pct) => {
    if (!mediaRef.current || !duration) return
    cancelPendingRestore()
    const target = pct * duration, curAb = abRangeRef.current
    if (curAb && (target < curAb[0] - 0.1 || target >= curAb[1] - 0.05)) clearAbLoop()
    mediaRef.current.currentTime = target; previousTimeRef.current = target; clock.set(target)
  }, [cancelPendingRestore, clearAbLoop, clock, duration])

  const handleSeekCueTime = useCallback((t) => {
    if (!mediaRef.current) return
    mediaRef.current.currentTime = t; previousTimeRef.current = t; clock.set(t)
  }, [clock])

  const handleControlsInteract = useCallback(() => { if (isPlayingRef.current) revealControls(true, 3000) }, [revealControls])
  const playWordAudio = useCallback((word, accent = 'us') => playDictAudio(word, wordAudioRef, accent), [])
  const handleSelectVocab = useCallback((idx, item) => { setSelectedVocabIndex(idx); setVocabDetail(item) }, [])
  const handleSelectSubtitleMode = useCallback((id) => { stopComparePlayback(); setStudyMode(id); setShowTranscript(true); setSelectedVocabIndex(null); setVocabDetail(null) }, [stopComparePlayback])

  const lookupWordDirect = useCallback(async (term, subtitleIndex, event) => {
    event?.stopPropagation?.()
    const clean = String(term || '').trim()
    if (!clean) return
    setDictModal({ open: true, term: clean, data: null, loading: true, error: '' })
    try {
      const r = await api.lookupWord(clean, { videoId: video?.id, subtitleIndex })
      if (r?.success && r.data) setDictModal({ open: true, term: clean, data: r.data, loading: false, error: '' })
      else setDictModal({ open: true, term: clean, data: null, loading: false, error: r?.message || '未找到该词条' })
    } catch (err) { setDictModal({ open: true, term: clean, data: null, loading: false, error: err?.message || '查词失败，请重试' }) }
  }, [video?.id])

  if (loading) return <div className="episode-state">加载中…</div>
  if (!video) {
    const offlineMissing = isDeviceOffline()
    return (
      <div className="episode-state">
        <h2>{offlineMissing ? `第 ${resolvedEpisode} 期尚未完成离线缓存` : `第 ${resolvedEpisode} 期不存在`}</h2>
        {offlineMissing && <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, margin: '8px 0 16px' }}>请联网后打开一次本集以补齐离线字幕，或返回播放其他已缓存课程。</p>}
        {!demoMode && <Link to="/">返回首页</Link>}
      </div>
    )
  }

  const badgeVocab = showVocabMeanings ? (parsedCues[currentCueIndex]?.badgeVocab || []) : []
  const mobilePrimaryMode = (!shadowingMode && MOBILE_PRIMARY_MODES.find((m) => m.id === studyMode)) || { id: 'subtitle', label: '字幕' }
  const cycleMobilePrimaryMode = () => {
    const ci = MOBILE_PRIMARY_MODES.findIndex((m) => m.id === studyMode)
    const next = ci === -1 ? MOBILE_PRIMARY_MODES[2] : MOBILE_PRIMARY_MODES[(ci + 1) % MOBILE_PRIMARY_MODES.length]
    handleSelectSubtitleMode(next.id)
  }
  const sourceUrl = video.youtube_url || video.source_url || video.original_url || video.url
  const transcriptNode = (
    <TranscriptPanel
      studyMode={studyMode} video={video} transcript={transcript} parsedCues={parsedCues}
      currentCueIndex={currentCueIndex} clock={clock} selectedVocabIndex={selectedVocabIndex} vocabDetail={vocabDetail}
      sentenceFavoriteIds={sentenceFavoriteIds} vocabFavoriteIds={vocabFavoriteIds} notes={notes}
      dictatedIndices={dictatedIndices} recordingIndex={recordingIndex} recordedIndices={recordedIndices}
      playingRecordingIndex={playingRecordingIndex} setItemRef={setTranscriptItemRef}
      onSelectCue={handleSelectCue} onLookup={lookupWordDirect} onOpenNote={openNoteSheet}
      onToggleFav={toggleFavorite} onOpenSentenceNotebook={openSentenceNotebook} onOpenVocabNotebook={openVocabNotebook}
      onDictate={openDictationAt} onRecord={toggleRecording} onPlayRec={playRecording} onDeleteRec={deleteRecording}
      onSelectVocab={handleSelectVocab} onToggleVocabFav={toggleVocabFavorite} onPlayWord={playWordAudio}
    />
  )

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
            ? <button type="button" className="header-home-link" onClick={() => showActionMessage('当前为试用课程')}><PlayerIcon name="chevLeft" size={16} /> <span>返回</span></button>
            : originState
              ? <button type="button" className="header-home-link" onClick={handleBackNav}><PlayerIcon name="chevLeft" size={16} /> <span>{originState.fromLabel}</span></button>
              : <Link to="/" className="header-home-link"><PlayerIcon name="chevLeft" size={16} /> <span>课程库</span></Link>}
          <span className="header-ep-badge">EP {video.episode}</span>
          <h1 className="header-ep-title" title={video.title}>{video.title}</h1>
          {!demoMode && (
            <div className="header-ep-pager">
              {video.prevVideo && <Link to={`/episode/${video.prevVideo.episode}`} state={nextHopState} className="header-nav-link" title={`上一期：${video.prevVideo.title}`} aria-label="上一期"><PlayerIcon name="chevLeft" size={15} /></Link>}
              {video.nextVideo && <Link to={`/episode/${video.nextVideo.episode}`} state={nextHopState} className="header-nav-link next" title={`下一期：${video.nextVideo.title}`} aria-label="下一期"><PlayerIcon name="chevRight" size={15} /></Link>}
            </div>
          )}
        </div>
        <nav className="header-mode-tabs" aria-label="学习模式">
          {STUDY_MODES.map((m) => <button type="button" key={m.id} className={studyMode === m.id ? 'active' : ''} onClick={() => { stopComparePlayback(); setStudyMode(m.id); setShowTranscript(true); if (m.id !== 'vocab') { setSelectedVocabIndex(null); setVocabDetail(null) } }}>{m.label}</button>)}
        </nav>
        <div className="episode-header-actions">
          <button type="button" title="导出字幕" aria-label="导出字幕" onClick={() => setShowDownloadOptions(true)}><PlayerIcon name="download" size={18} /></button>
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
                    onMouseMove={() => { if (isPlaying && Date.now() - manualHideAtRef.current > 400 && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) revealControls(true, 3000) }}
                    onMouseLeave={() => { if (isPlaying && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) scheduleHideControls(800) }}
                  >
                    <video
                      ref={mediaRef} className={videoHidden ? 'video-hidden' : undefined} src={activeMediaSrc}
                      poster={syncedOfflineStatus.localCoverUrl || video?.cover || ''} playsInline webkit-playsinline="true" x5-video-player-type="h5" x5-playsinline="true" preload="auto"
                      onClick={handleVideoSurfaceClick}
                      onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration); e.currentTarget.playbackRate = playbackRate; applyPendingLocalSwitch(e.currentTarget); applyPendingSeek(e.currentTarget) }}
                      onCanPlay={(e) => { if (pendingLocalSwitchRef.current && !e.currentTarget.seeking) applyPendingLocalSwitch(e.currentTarget); if (pendingRestoreRef.current && !e.currentTarget.seeking) applyPendingSeek(e.currentTarget) }}
                      onTimeUpdate={handleTimeUpdate} onSeeked={handleSeeked}
                      onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)}
                      onError={(e) => {
                        if (!activeLocalMediaUrl) return
                        const code = e.currentTarget?.error?.code || 0
                        if (isDeviceOffline()) {
                          showActionMessage(`本地缓存读取失败（code=${code}）`)
                          return
                        }
                        setLocalMediaFailedUrl(activeLocalMediaUrl)
                        showActionMessage(`本地缓存读取失败（code=${code}），已回退在线播放`)
                      }}
                      onEnded={() => {
                        setIsPlaying(false)
                        if (!demoMode && video?.id && !isVideoStudied) { setIsVideoStudied(true); repo.saveProgress(video.id, Math.max(0, transcript.length - 1), true).catch(() => {}) }
                        if (videoLoop && mediaRef.current) { mediaRef.current.currentTime = 0; mediaRef.current.play().catch(() => {}); return }
                        if (!demoMode && autoNext && video.nextVideo) navigate(`/episode/${video.nextVideo.episode}`)
                      }}
                    />
                    <div className="video-top-overlay" onClickCapture={handleControlsInteract}>
                      <div className="video-overlay-left">
                        {demoMode
                          ? <button type="button" className="video-overlay-button" title="首页" aria-label="首页" onClick={() => showActionMessage('当前为试用课程')}><Icon name="home" size={16} /></button>
                          : originState
                            ? <button type="button" className="video-overlay-button" title={originState.fromLabel} aria-label={originState.fromLabel} onClick={handleBackNav}><Icon name="arrowLeft" size={16} /></button>
                            : <Link to="/" className="video-overlay-button" title="首页" aria-label="首页"><Icon name="home" size={16} /></Link>}
                        {!demoMode && video.prevVideo && <Link to={`/episode/${video.prevVideo.episode}`} state={nextHopState} className="video-overlay-button" title="上一期" aria-label="上一期"><PlayerIcon name="chevLeft" size={16} /></Link>}
                        {!demoMode && video.nextVideo && <Link to={`/episode/${video.nextVideo.episode}`} state={nextHopState} className="video-overlay-button" title="下一期" aria-label="下一期"><PlayerIcon name="chevRight" size={16} /></Link>}
                      </div>
                      <div className="video-title-badge">
                        {badgeVocab.map((item, idx) => <span key={item.id || idx} className="badge-vocab-item"><strong>{item.word}</strong><span>{item.meaning || item.definition || item.translation || item.type}</span></span>)}
                      </div>
                      <div className="video-overlay-right">
                        {offlineSupported && !demoMode && (
                          <button type="button" className={`video-overlay-button ${syncedOfflineStatus.status === 'cached' ? 'cached-active' : syncedOfflineStatus.status === 'downloading' ? 'caching-active' : ''}`} title={syncedOfflineStatus.status === 'cached' ? '已离线缓存（点击管理）' : syncedOfflineStatus.status === 'downloading' ? `缓存中 ${syncedOfflineStatus.progress || 0}%（点击取消）` : '缓存本集视频'} aria-label={syncedOfflineStatus.status === 'cached' ? '已离线缓存' : syncedOfflineStatus.status === 'downloading' ? '取消离线缓存' : '缓存本集视频'} onClick={handleOfflineCacheAction}>
                            {syncedOfflineStatus.status === 'downloading' ? <span className="video-overlay-progress">{syncedOfflineStatus.progress || 0}%</span> : <Icon name={syncedOfflineStatus.status === 'cached' ? 'hardDrive' : 'download'} size={16} />}
                          </button>
                        )}
                        <button type="button" className={`video-overlay-button ${isVideoFavorite ? 'favorite-active' : ''}`} title={isVideoFavorite ? '取消收藏' : '收藏'} aria-label={isVideoFavorite ? '取消收藏' : '收藏'} onClick={toggleVideoFavorite}><Icon name="star" size={16} /></button>
                        <button type="button" disabled={videoProgressPending} aria-busy={videoProgressPending} className={`video-overlay-button ${isVideoStudied ? 'studied-active' : ''}`} title={isVideoStudied ? '标记未学' : '标记已学'} aria-label={isVideoStudied ? '标记未学' : '标记已学'} onClick={toggleVideoStudied}><PlayerIcon name="checkCircle" size={16} /></button>
                        <button type="button" className="video-overlay-button mobile-more-button" title="更多" aria-label="更多" onClick={() => setShowSettings(true)}><Icon name="moreHorizontal" size={16} /></button>
                        <button type="button" className="video-overlay-button desktop-video-settings" title="设置" aria-label="设置" onClick={() => setShowSettings(true)}><Icon name="moreHorizontal" size={16} /></button>
                      </div>
                    </div>
                    <PlayerProgressBar clock={clock} duration={duration} fallbackDuration={video.duration} abRange={abRange} abPoints={abPoints} isFullscreen={isFullscreen} onSeekPct={handleSeekPct} onToggleFullscreen={toggleFullscreen} onInteract={handleControlsInteract} />
                  </div>
                </div>
              </div>
              <PlayerToolbar
                isPlaying={isPlaying} abPointsLength={abPoints.length} singleLoop={singleLoop} pauseAtEnd={pauseAtEnd}
                studyMode={studyMode} playbackRate={playbackRate} showSpeedMenu={showSpeedMenu} videoHidden={videoHidden} isFullscreen={isFullscreen}
                onMoveCue={moveCue} onTogglePlay={togglePlay} onMarkAb={markAbPoint} onToggleSingleLoop={toggleSingleLoop}
                onTogglePauseAtEnd={togglePauseAtEnd} onToggleIntensive={toggleIntensiveMode}
                onToggleSpeedMenu={() => setShowSpeedMenu((v) => !v)} onSelectRate={selectPlaybackRate}
                onToggleVideoHidden={() => setVideoHidden((v) => !v)} onToggleFullscreen={toggleFullscreen}
              />
            </div>
            <nav className="mobile-mode-tabs" aria-label="移动端学习模式">
              <button type="button" className={MOBILE_PRIMARY_MODES.some((m) => m.id === studyMode) ? 'active' : ''} onClick={cycleMobilePrimaryMode}>
                <span className="mobile-primary-mode-label">{mobilePrimaryMode.label}<svg className="mobile-primary-mode-switch-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 7h12m0 0l-4-4m4 4l-4 4M16 17H4m0 0l4 4m-4-4l4-4" /></svg></span>
              </button>
              {MOBILE_MODE_MAP.map((m) => (
                <button type="button" key={m.id} className={studyMode === m.id ? 'active' : ''} onClick={() => { stopComparePlayback(); setStudyMode(m.id); setShowTranscript(true); if (m.id !== 'vocab') { setSelectedVocabIndex(null); setVocabDetail(null) } }}>{m.label}</button>
              ))}
            </nav>
          </div>

          <div className="episode-player-below">
            <div className="current-cue-card">
              <div className="current-cue-header">
                <div className="current-cue-actions">
                  <span className="current-cue-index">第 {currentCueIndex + 1} / {transcript.length} 句</span>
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
                  <ShadowingStudio
                    cue={currentCue}
                    cueIndex={currentCueIndex}
                    totalCues={transcript.length}
                    tokens={parsedCues[currentCueIndex]?.tokens}
                    clock={clock}
                    subtitleFontSize={subtitleFontSize}
                    hasNote={Boolean(notes[currentCueIndex])}
                    isFavorite={isFavorite}
                    isInNotebook={isInNotebook}
                    recordedIndices={recordedIndices}
                    recordingIndex={recordingIndex}
                    recordingStartedAt={recordingStartedAt}
                    recordingStream={recordingStream}
                    recordingMetaMap={recordingMetaMap}
                    recordingError={recordingError}
                    playingRecordingIndex={playingRecordingIndex}
                    comparePhase={comparePhase}
                    isPlaying={isPlaying}
                    onToggleCuePlay={toggleShadowCuePlay}
                    onMoveCue={moveShadowCue}
                    onSelectCue={(i) => seekToCue(i, false)}
                    onToggleRecord={toggleRecording}
                    onPlayRecording={playRecording}
                    onCompare={startComparePlayback}
                    onStopCompare={stopComparePlayback}
                    onDeleteRecording={deleteRecording}
                    onLookup={lookupWordDirect}
                    onOpenNote={openNoteSheet}
                    onToggleFavorite={() => toggleFavorite()}
                    onOpenNotebook={() => openNotebookModal('sentence', currentCue?.id || currentCueIndex, video?.id)}
                  />
                ) : studyMode === 'dictation' ? (
                  <DictationStudio
                    cue={currentCue}
                    cueIndex={currentCueIndex}
                    totalCues={transcript.length}
                    transcript={transcript}
                    vocabWords={vocabWordSet}
                    dictatedCount={dictatedIndices.size}
                    isCueDictated={dictatedIndices.has(currentCueIndex)}
                    onMarkCueDictated={markCueDictated}
                    onPlayCue={() => { tempSliceRef.current = null; if (mediaRef.current) mediaRef.current.playbackRate = playbackRate; playCurrentCue() }}
                    onPlayCueSlow={playCurrentCueSlow}
                    onPlayWordSlice={playWordSlice}
                    onMoveCue={(dir) => { tempSliceRef.current = null; if (mediaRef.current) mediaRef.current.playbackRate = playbackRate; moveCue(dir) }}
                    onLookupWord={(w, idx) => lookupWordDirect(w, idx)}
                    onAddWordToNotebook={(w) => openNotebookModal('vocab', w, video?.id)}
                  />
                ) : currentCue && <>
                  <div className="current-cue-en" style={{ fontSize: `${subtitleFontSize}px` }}>
                    {studyMode === 'cloze' ? <ClozeCue cue={currentCue} /> : <ActiveCueWords tokens={parsedCues[currentCueIndex]?.tokens} cueIndex={currentCueIndex} clock={clock} onLookup={lookupWordDirect} />}
                  </div>
                  <div className="current-cue-cn">{currentCue.cn}</div>
                </>}
              </div>
              {studyMode !== 'cloze' && studyMode !== 'dictation' && studyMode !== 'shadowing' && <RecordingControls idx={currentCueIndex} hasRecording={recordedIndices.has(currentCueIndex)} isPlayingRec={playingRecordingIndex === currentCueIndex} onPlay={playRecording} onReRecord={toggleRecording} onDelete={deleteRecording} />}
              {currentCue && <CueProgressBar clock={clock} cue={currentCue} variant="card" onSeekTime={handleSeekCueTime} />}
            </div>
          </div>
        </section>

        {studyMode !== 'dictation' && !shadowingMode && (showTranscript ? transcriptNode : (
          <section className="transcript-hidden-panel" aria-label="字幕已隐藏">
            <div className="transcript-hidden-list" aria-hidden="true">{transcriptNode}</div>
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

      {(showSettings || showDownloadOptions || nbModal.open || showNoteSheet || dictModal.open || clipsModal.open) && (
        <EpisodeOverlays
          settings={{
            open: showSettings, onClose: () => setShowSettings(false), shadowingMode, studyMode,
            onSelectSubtitleMode: handleSelectSubtitleMode, videoLoop, autoNext, singleLoop, pauseAtEnd, videoHidden, showVocabMeanings,
            onToggleVideoLoop: toggleVideoLoop, onToggleAutoNext: toggleAutoNext, onToggleSingleLoop: toggleSingleLoop, onTogglePauseAtEnd: togglePauseAtEnd,
            onToggleVideoHidden: () => setVideoHidden((v) => !v), onToggleVocabMeanings: () => setShowVocabMeanings((v) => !v),
            subtitleFontSize, onChangeFontSize: setSubtitleFontSize, themeMode,
            onOpenDownload: () => { setShowSettings(false); setShowDownloadOptions(true) },
            offlineSupported, demoMode, offlineStatus: syncedOfflineStatus, onOfflineAction: handleOfflineCacheAction, onDeleteOffline: handleDeleteOfflineCache,
            author: video.author, sourceUrl, onSelectAuthor: () => { setShowSettings(false); navigate(`/?author=${encodeURIComponent(video.author)}`) },
          }}
          download={{ open: showDownloadOptions, onClose: () => setShowDownloadOptions(false), onDownload: downloadSubtitles }}
          notebook={{
            open: nbModal.open, target: nbModal.target, notebooks: nbModal.list, loading: nbModal.loading,
            name: nbModal.name, onNameChange: (name) => setNbModal((m) => ({ ...m, name })),
            creating: nbModal.creating, addingId: nbModal.addingId, message: nbModal.message,
            onClose: closeNotebookModal, onCreateAndAdd: createNotebookAndAdd, onAdd: addToNotebook,
          }}
          note={{
            open: showNoteSheet, cue: noteCue, content: noteContent, onContentChange: setNoteContent,
            hasExisting: noteTargetIndex !== null && Boolean(notes[noteTargetIndex]), saving: noteSaving,
            onClose: closeNoteSheet, onSave: saveNote, onDelete: deleteNote,
          }}
          dict={{
            open: dictModal.open, term: dictModal.term, data: dictModal.data, loading: dictModal.loading, error: dictModal.error,
            preferOther: video?.id || '',
            onClose: () => setDictModal((m) => ({ ...m, open: false })), onPlayAudio: playWordAudio,
            onAddNotebook: (word) => openNotebookModal('vocab', word, video?.id),
            onOpenClips: (word) => {
              mediaRef.current?.pause()
              setDictModal((m) => ({ ...m, open: false }))
              setClipsModal({ open: true, term: word })
            },
          }}
          clips={{
            open: clipsModal.open, term: clipsModal.term, preferOther: video?.id || '',
            onClose: () => setClipsModal((m) => ({ ...m, open: false })),
          }}
        />
      )}
    </div>
  )
}
