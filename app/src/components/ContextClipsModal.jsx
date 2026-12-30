import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import api from '../services/api'
import { unwrap } from '../lib/media-utils.js'
import { formatPlaybackTime } from '../lib/episode-player.js'
import { getOfflineEpisodeStatus, isDeviceOffline } from '../lib/native.js'
import { clearClipsResume, readClipsResume, writeClipsResume } from '../lib/navigation.js'
import { Icon } from './Icons.jsx'
import './ContextClipsModal.css'

const LEAD_SEC = 0.15
const TAIL_SEC = 0.35

function labelForPath(pathname) {
  if (pathname.startsWith('/vocab')) return '返回背词'
  if (pathname.startsWith('/clips')) return '返回语境'
  if (pathname.startsWith('/search')) return '返回搜索'
  if (/^\/notebooks\/[^/]+\/review/.test(pathname)) return '返回复习'
  if (pathname.startsWith('/notebooks')) return '返回复习本'
  if (pathname.startsWith('/favorites')) return '返回收藏'
  if (pathname.startsWith('/episode/')) return '返回原课'
  return '返回上一页'
}

function isWordChar(ch) {
  return Boolean(ch) && /[A-Za-z0-9']/.test(ch)
}

function highlightPhrase(text, query, matchMode) {
  const content = String(text || '')
  const q = String(query || '').trim()
  if (!content || !q) return content
  const lower = content.toLowerCase()
  const qLower = q.toLowerCase()
  const isAscii = /^[\u0020-\u007E]+$/.test(q)
  const wordOnly = isAscii && matchMode === 'word'
  const out = []
  let cursor = 0
  let pos = 0
  while ((pos = lower.indexOf(qLower, pos)) !== -1) {
    const end = pos + q.length
    if (!wordOnly || (!isWordChar(content[pos - 1]) && !isWordChar(content[end]))) {
      if (pos > cursor) out.push(<span key={'t-' + cursor}>{content.slice(cursor, pos)}</span>)
      out.push(<mark key={'m-' + pos} className="cc-mark">{content.slice(pos, end)}</mark>)
      cursor = end
      pos = end
    } else {
      pos += 1
    }
  }
  if (cursor < content.length) out.push(<span key={'t-' + cursor}>{content.slice(cursor)}</span>)
  return out.length ? out : content
}

function resolvePlayableUrl(clip, fallbackOnline) {
  if (!clip) return ''
  if (!fallbackOnline) {
    const off = getOfflineEpisodeStatus(clip.episode)
    if (off?.status === 'cached' && off.localVideoUrl) return off.localVideoUrl
  }
  return clip.video_url || ''
}

export default function ContextClipsModal({
  open, term = '', preferOther = '', initialClipId = '', singleClip = null, onClose,
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const videoRef = useRef(null)
  const pendingResumeIndexRef = useRef(null)
  const singleEp = singleClip ? Number(singleClip.episode) : NaN
  const singleSubIdx = singleClip ? Number(singleClip.subIndex) : NaN
  const isSingle = Boolean(singleClip && Number.isInteger(singleEp) && singleEp > 0 && Number.isInteger(singleSubIdx) && singleSubIdx >= 0)
  const [accent, setAccent] = useState('全部')
  const [payload, setPayload] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [index, setIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [slowMode, setSlowMode] = useState(false)
  const [loopClip, setLoopClip] = useState(false)
  const [showCn, setShowCn] = useState(true)
  const [showContext, setShowContext] = useState(false)
  const [fallbackOnline, setFallbackOnline] = useState(false)
  const progressFillRef = useRef(null)
  const seekedClipRef = useRef('')
  const setProgressWidth = useCallback((ratio) => {
    if (progressFillRef.current) progressFillRef.current.style.width = `${Math.round(ratio * 100)}%`
  }, [])

  useEffect(() => {
    if (!open) return
    if (isSingle) {
      setAccent('全部')
      pendingResumeIndexRef.current = null
    } else {
      const curPath = location.pathname + location.search
      const resumed = readClipsResume(curPath)
      if (resumed && resumed.term.toLowerCase() === String(term || '').trim().toLowerCase()) {
        clearClipsResume()
        setAccent(resumed.accent || '全部')
        pendingResumeIndexRef.current = Number.isInteger(resumed.index) ? resumed.index : 0
      } else {
        setAccent('全部')
        pendingResumeIndexRef.current = null
      }
    }
    setError('')
    setFallbackOnline(false)
    setProgressWidth(0)
  }, [open, term, isSingle, singleEp, singleSubIdx, location.pathname, location.search, setProgressWidth])

  useEffect(() => {
    if (!open) return
    if (isSingle) {
      let active = true
      setLoading(true)
      setError('')
      api.getClip(singleEp, singleSubIdx).then((raw) => {
        if (!active) return
        const data = unwrap(raw, {})
        const list = data.clip ? [data.clip] : []
        setPayload({ clips: list, accents: [], total_all: list.length, match_mode: 'none' })
        setIndex(0)
        setFallbackOnline(false)
        setProgressWidth(0)
        seekedClipRef.current = ''
      }).catch((err) => {
        if (!active) return
        setPayload(null)
        setError(err?.offline || isDeviceOffline() ? '当前处于离线模式，未缓存该集原声视频' : (err?.message || '加载原句片段失败'))
      }).finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }
    if (!term?.trim()) return
    let active = true
    setLoading(true)
    setError('')
    api.searchClips(term.trim(), { accent, preferOther, pin: accent === '全部' ? initialClipId : '', limit: 40 }).then((raw) => {
      if (!active) return
      const data = unwrap(raw, {})
      setPayload(data)
      const list = Array.isArray(data.clips) ? data.clips : []
      if (pendingResumeIndexRef.current !== null) {
        const target = Math.min(Math.max(pendingResumeIndexRef.current, 0), Math.max(list.length - 1, 0))
        pendingResumeIndexRef.current = null
        setIndex(target)
      } else if (initialClipId && accent === '全部') {
        const found = list.findIndex((c) => c.clip_id === initialClipId)
        setIndex(found >= 0 ? found : 0)
      } else {
        setIndex(0)
      }
      setFallbackOnline(false)
      setProgressWidth(0)
      seekedClipRef.current = ''
    }).catch((err) => {
      if (!active) return
      setPayload(null)
      setError(err?.offline || isDeviceOffline() ? '当前处于离线模式，原声语境检索需联网使用' : (err?.message || '加载原声切片失败'))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, term, isSingle, singleEp, singleSubIdx, accent, preferOther, initialClipId, setProgressWidth])

  const clips = useMemo(() => (Array.isArray(payload?.clips) ? payload.clips : []), [payload])
  const clip = clips[index] || null
  const clipStart = clip ? Math.max(0, Number(clip.start_sec || 0) - LEAD_SEC) : 0
  const clipEnd = clip ? Math.max(clipStart + 0.5, Number(clip.end_sec || 0) + TAIL_SEC) : 0
  const mediaSrc = useMemo(() => resolvePlayableUrl(clip, fallbackOnline), [clip, fallbackOnline])
  const highlightedEn = useMemo(
    () => (clip ? (isSingle ? clip.en_text : highlightPhrase(clip.en_text, term, payload?.match_mode)) : ''),
    [clip, isSingle, term, payload?.match_mode],
  )

  const seekAndPlay = useCallback((shouldPlay = true) => {
    const el = videoRef.current
    if (!el || !clip) return
    try {
      el.playbackRate = slowMode ? 0.75 : 1
      el.currentTime = clipStart
    } catch {}
    setProgressWidth(0)
    if (shouldPlay) {
      el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false))
    } else {
      el.pause()
      setIsPlaying(false)
    }
  }, [clip, clipStart, setProgressWidth, slowMode])

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.playbackRate = slowMode ? 0.75 : 1
  }, [slowMode])

  useEffect(() => {
    if (!open || !clip) return
    seekedClipRef.current = ''
    setFallbackOnline(false)
    setProgressWidth(0)
    const el = videoRef.current
    if (el && el.readyState >= 1 && el.currentSrc && mediaSrc && el.currentSrc.includes(mediaSrc.split('?')[0])) {
      seekedClipRef.current = clip.clip_id
      seekAndPlay(true)
    }
  }, [open, clip, mediaSrc, seekAndPlay, setProgressWidth])

  const handleLoadedMetadata = useCallback(() => {
    if (!clip || seekedClipRef.current === clip.clip_id) return
    seekedClipRef.current = clip.clip_id
    seekAndPlay(true)
  }, [clip, seekAndPlay])

  const handleTimeUpdate = useCallback(() => {
    const el = videoRef.current
    if (!el || !clip) return
    const span = Math.max(clipEnd - clipStart, 0.2)
    const ratio = Math.min(1, Math.max(0, (el.currentTime - clipStart) / span))
    setProgressWidth(ratio)
    if (el.currentTime >= clipEnd) {
      if (loopClip) {
        el.currentTime = clipStart
        if (el.paused) el.play().catch(() => {})
      } else {
        el.pause()
        setIsPlaying(false)
      }
    }
  }, [clip, clipStart, clipEnd, loopClip, setProgressWidth])

  const togglePlay = useCallback(() => {
    const el = videoRef.current
    if (!el || !clip) return
    if (el.paused) {
      if (el.currentTime >= clipEnd - 0.05 || el.currentTime < clipStart - 0.2) {
        el.currentTime = clipStart
      }
      el.playbackRate = slowMode ? 0.75 : 1
      el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false))
    } else {
      el.pause()
      setIsPlaying(false)
    }
  }, [clip, clipStart, clipEnd, slowMode])

  const goPrev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), [])
  const goNext = useCallback(() => setIndex((i) => Math.min(Math.max(clips.length - 1, 0), i + 1)), [clips.length])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
      if (e.key === 'Escape') { e.preventDefault(); onClose?.() }
      else if (!isSingle && e.key === 'ArrowLeft') { e.preventDefault(); goPrev() }
      else if (!isSingle && e.key === 'ArrowRight') { e.preventDefault(); goNext() }
      else if (e.code === 'Space') { e.preventDefault(); togglePlay() }
      else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); seekAndPlay(true) }
      else if (e.key === 's' || e.key === 'S') { e.preventDefault(); setSlowMode((v) => !v) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, isSingle, onClose, goPrev, goNext, togglePlay, seekAndPlay])

  if (!open) return null
  const accents = !isSingle && Array.isArray(payload?.accents) ? payload.accents : []
  const totalAll = Number(payload?.total_all || 0)
  const headerTitle = isSingle ? (singleClip?.label || `EP ${singleEp} · 第 ${singleSubIdx + 1} 句`) : term

  const jumpToEpisode = () => {
    if (!clip) return
    const fromPath = location.pathname + location.search
    const fromLabel = labelForPath(location.pathname)
    if (!isSingle) {
      writeClipsResume({ path: fromPath, term: String(term || '').trim(), accent, index })
    }
    if (location.pathname.startsWith('/episode/')) onClose?.()
    navigate(`/episode/${clip.episode}?type=sentence&index=${clip.sub_index}`, {
      state: { fromLabel, fromPath },
    })
  }

  return (
    <div className="cc-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label={isSingle ? `原句预览 ${headerTitle}` : `原声语境 ${term}`}>
      <div className="cc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cc-header">
          <div className="cc-title-wrap">
            <span className="cc-title-badge"><Icon name="film" size={14} /><span>{isSingle ? '原句预览' : '原声语境'}</span></span>
            <h3 className="cc-term" title={headerTitle}>{headerTitle}</h3>
          </div>
          <div className="cc-header-right">
            {!isSingle && clips.length > 0 && <span className="cc-counter">{index + 1} / {clips.length}</span>}
            <button type="button" className="cc-close-btn" data-native-back-close aria-label={isSingle ? '关闭原句预览' : '关闭原声语境'} onClick={onClose}><Icon name="x" size={18} /></button>
          </div>
        </div>

        {accents.length > 1 && (
          <div className="cc-accents" role="tablist" aria-label="按口音筛选">
            <button type="button" className={`cc-accent-btn${accent === '全部' ? ' active' : ''}`} onClick={() => setAccent('全部')}>
              <span>全部</span><small>{totalAll}</small>
            </button>
            {accents.map((item) => (
              <button key={item.name} type="button" className={`cc-accent-btn${accent === item.name ? ' active' : ''}`} onClick={() => setAccent(item.name)}>
                <span>{item.name}</span><small>{item.count}</small>
              </button>
            ))}
          </div>
        )}

        <div className="cc-body">
          {loading && <div className="cc-state">{isSingle ? '正在加载原句视频…' : '正在检索全库原声片段…'}</div>}
          {!loading && error && <div className="cc-state cc-state-error">{error}</div>}
          {!loading && !error && !clip && <div className="cc-state">{isSingle ? '暂未找到该句对应的原声视频片段' : `全库暂未找到包含「${term}」的视频片段`}</div>}

          {!loading && !error && clip && (
            <>
              <div className="cc-stage">
                <video
                  ref={videoRef}
                  className="cc-video"
                  src={mediaSrc}
                  poster={clip.cover}
                  playsInline
                  preload="auto"
                  onClick={togglePlay}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onError={() => { if (!fallbackOnline && mediaSrc !== clip.video_url) setFallbackOnline(true) }}
                />
                <div className="cc-stage-meta">
                  <span className="cc-ep-chip">EP {clip.episode} · {clip.accent}{clip.is_current_video ? ' · 当前集' : ''}</span>
                  <span className="cc-time-chip">{formatPlaybackTime(clip.start_sec)} – {formatPlaybackTime(clip.end_sec)}</span>
                </div>
                <div className="cc-progress-track"><div ref={progressFillRef} className="cc-progress-fill" /></div>
              </div>

              <div className="cc-subtitle-box">
                <p className="cc-en-text">{highlightedEn}</p>
                {showCn && clip.cn_text && <p className="cc-cn-text">{clip.cn_text}</p>}
                {showContext && (clip.prev_en || clip.next_en) && (
                  <div className="cc-ctx-lines">
                    {clip.prev_en && <span>上句：{clip.prev_en}</span>}
                    {clip.next_en && <span>下句：{clip.next_en}</span>}
                  </div>
                )}
                <div className="cc-sub-toggles">
                  <button type="button" className={`cc-mini-toggle${showCn ? ' active' : ''}`} onClick={() => setShowCn((v) => !v)}>
                    <Icon name={showCn ? 'eye' : 'eyeOff'} size={13} /><span>{showCn ? '中文释义' : '隐藏中文'}</span>
                  </button>
                  {(clip.prev_en || clip.next_en) && (
                    <button type="button" className={`cc-mini-toggle${showContext ? ' active' : ''}`} onClick={() => setShowContext((v) => !v)}>
                      <span>{showContext ? '收起上下句' : '看上下句'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className={`cc-controls${isSingle ? ' cc-controls-single' : ''}`}>
                {!isSingle && <button type="button" className="cc-ctrl-btn" onClick={goPrev} disabled={index <= 0}><Icon name="chevronLeft" size={16} /><span>上一条</span></button>}
                <button type="button" className="cc-ctrl-btn" onClick={() => seekAndPlay(true)}><Icon name="rotateCcw" size={15} /><span>重播</span></button>
                <button type="button" className="cc-ctrl-btn primary" onClick={togglePlay}><Icon name={isPlaying ? 'pause' : 'play'} size={15} /><span>{isPlaying ? '暂停' : '播放'}</span></button>
                <button type="button" className={`cc-ctrl-btn${slowMode ? ' active' : ''}`} onClick={() => setSlowMode((v) => !v)}><span>0.75x</span></button>
                <button type="button" className={`cc-ctrl-btn${loopClip ? ' active' : ''}`} onClick={() => setLoopClip((v) => !v)}><Icon name="repeat" size={15} /><span>循环</span></button>
                {!isSingle && <button type="button" className="cc-ctrl-btn" onClick={goNext} disabled={index >= clips.length - 1}><span>下一条</span><Icon name="chevronRight" size={16} /></button>}
              </div>

              <div className="cc-footer">
                <div className="cc-source-info">
                  <span className="cc-source-title" title={clip.title}>{clip.title}</span>
                  <span className="cc-source-sub">{[clip.author, clip.category, clip.level ? `Lv.${clip.level}` : ''].filter(Boolean).join(' · ') || `第 ${clip.episode} 期`}</span>
                </div>
                <button type="button" className="cc-jump-btn" onClick={jumpToEpisode}><span>进入原集</span><Icon name="externalLink" size={14} /></button>
              </div>
              <div className="cc-kbd-hint">{isSingle ? '快捷键：Space 播放/暂停 · R 重播 · S 0.75x 慢速 · Esc 关闭' : '快捷键：←/→ 切换 · Space 播放/暂停 · R 重播 · S 0.75x 慢速 · Esc 关闭'}</div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
