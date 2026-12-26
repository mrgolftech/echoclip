import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../Icons.jsx'
import { PlayerIcon } from './EpisodeIcons.jsx'
import { ActiveCueWords } from './TranscriptPanel.jsx'
import './ShadowingStudio.css'

const BAR_COUNT = 16
const MAX_RECORD_SEC = 30
const EMPTY_LEVELS = Array.from({ length: BAR_COUNT }, () => 0.14)

function formatSec(sec) {
  const s = Number(sec)
  if (!Number.isFinite(s) || s < 0) return '0.0s'
  return `${s.toFixed(1)}s`
}

function formatTimer(ms) {
  const total = Math.max(0, ms / 1000)
  const mm = Math.floor(total / 60)
  const ss = Math.floor(total % 60)
  const tenth = Math.floor((total * 10) % 10)
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${tenth}`
}

function useLiveWave(stream, active) {
  const [levels, setLevels] = useState(EMPTY_LEVELS)
  useEffect(() => {
    if (!active || !stream) { setLevels(EMPTY_LEVELS); return undefined }
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    let ctx = null
    let rafId = null
    let fallbackTimer = null
    let cancelled = false

    const startFallback = () => {
      if (cancelled) return
      let tick = 0
      fallbackTimer = window.setInterval(() => {
        tick += 0.45
        setLevels(Array.from({ length: BAR_COUNT }, (_, i) => (
          0.22 + 0.55 * Math.abs(Math.sin(tick + i * 0.55))
        )))
      }, 90)
    }

    if (!AudioCtx) { startFallback(); return () => { cancelled = true; window.clearInterval(fallbackTimer) } }

    try {
      ctx = new AudioCtx()
      const src = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 64
      analyser.smoothingTimeConstant = 0.72
      src.connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)

      const loop = () => {
        if (cancelled) return
        analyser.getByteFrequencyData(data)
        const step = Math.max(1, Math.floor(data.length / BAR_COUNT))
        const next = []
        for (let i = 0; i < BAR_COUNT; i++) {
          let sum = 0
          for (let j = 0; j < step; j++) sum += data[Math.min(i * step + j, data.length - 1)] || 0
          const avg = sum / step / 255
          next.push(Math.max(0.14, Math.min(1, avg * 1.45)))
        }
        setLevels(next)
        rafId = window.requestAnimationFrame(loop)
      }
      if (ctx.state === 'suspended') ctx.resume?.().catch(() => {})
      loop()
    } catch {
      startFallback()
    }

    return () => {
      cancelled = true
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer)
      if (ctx) ctx.close?.().catch(() => {})
    }
  }, [active, stream])
  return levels
}

const ShadowingStudio = memo(function ShadowingStudio({
  cue, cueIndex, totalCues, tokens, clock, subtitleFontSize,
  hasNote, isFavorite, isInNotebook,
  recordedIndices, recordingIndex, recordingStartedAt, recordingStream,
  recordingMetaMap, recordingError, playingRecordingIndex, comparePhase, isPlaying,
  onToggleCuePlay, onMoveCue, onSelectCue,
  onToggleRecord, onPlayRecording, onCompare, onStopCompare, onDeleteRecording,
  onLookup, onOpenNote, onToggleFavorite, onOpenNotebook,
}) {
  const [showCn, setShowCn] = useState(() => {
    try { return localStorage.getItem('echoclip_shadow_show_cn') !== '0' } catch { return true }
  })
  const [slowMode, setSlowMode] = useState(() => {
    try { return localStorage.getItem('echoclip_shadow_slow') === '1' } catch { return false }
  })
  const [revealCnOnce, setRevealCnOnce] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const dotsRef = useRef(null)

  const activeRate = slowMode ? 0.75 : undefined
  const isRecording = recordingIndex === cueIndex
  const hasRecording = recordedIndices.has(cueIndex)
  const isPlayingMyRec = playingRecordingIndex === cueIndex
  const isComparing = comparePhase !== 'idle'
  const isPlayingOriginal = isPlaying && !isComparing
  const recDuration = recordingMetaMap?.[cueIndex]?.duration
  const cueDuration = useMemo(() => {
    const s = Number(cue?.start), e = Number(cue?.end)
    return Number.isFinite(s) && Number.isFinite(e) && e > s ? e - s : 0
  }, [cue?.end, cue?.start])

  const waveLevels = useLiveWave(recordingStream, isRecording)

  useEffect(() => { setRevealCnOnce(false) }, [cueIndex])

  useEffect(() => {
    if (!isRecording || !recordingStartedAt) { setElapsedMs(0); return undefined }
    const tick = () => setElapsedMs(Date.now() - recordingStartedAt)
    tick()
    const id = window.setInterval(tick, 80)
    return () => window.clearInterval(id)
  }, [isRecording, recordingStartedAt])

  useEffect(() => {
    const activeBtn = dotsRef.current?.querySelector('.ss-dot-btn.active')
    activeBtn?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [cueIndex])

  const toggleSlowMode = () => {
    setSlowMode((prev) => {
      const next = !prev
      try { localStorage.setItem('echoclip_shadow_slow', next ? '1' : '0') } catch {}
      return next
    })
  }

  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return
      if (document.querySelector('.settings-overlay, .dc-overlay, .cc-overlay, .notebook-overlay, .note-overlay, .download-format-overlay')) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'r') { e.preventDefault(); onToggleRecord(cueIndex) }
      else if (e.code === 'Space') { e.preventDefault(); if (isRecording) onToggleRecord(cueIndex); else onToggleCuePlay(activeRate) }
      else if (key === 's') { e.preventDefault(); toggleSlowMode() }
      else if (key === 'p' && hasRecording) { e.preventDefault(); onPlayRecording(cueIndex) }
      else if (key === 'c' && hasRecording) { e.preventDefault(); if (isComparing) onStopCompare(); else onCompare(cueIndex, { rate: activeRate }) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); onMoveCue(-1, activeRate) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); onMoveCue(1, activeRate) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeRate, cueIndex, hasRecording, isComparing, isRecording, onCompare, onMoveCue, onPlayRecording, onStopCompare, onToggleCuePlay, onToggleRecord])

  const toggleShowCn = () => {
    setShowCn((prev) => {
      const next = !prev
      try { localStorage.setItem('echoclip_shadow_show_cn', next ? '1' : '0') } catch {}
      return next
    })
  }

  const cnVisible = showCn || revealCnOnce
  const statusInfo = isRecording
    ? { cls: 'recording', text: `正在录音 ${formatTimer(elapsedMs)}` }
    : comparePhase === 'original'
      ? { cls: 'comparing', text: '对比播放 1/2 · 正在播原声' }
      : comparePhase === 'gap'
        ? { cls: 'comparing', text: '对比播放 · 停顿衔接中…' }
        : comparePhase === 'mine'
          ? { cls: 'comparing', text: '对比播放 2/2 · 正在播我的录音' }
          : hasRecording
            ? { cls: 'saved', text: `已录本句${recDuration ? ` · ${formatSec(recDuration)}` : ''} · 仅存本机` }
            : { cls: '', text: `原声 ${cueDuration > 0 ? formatSec(cueDuration) : '--'} · 点击下方开始跟读` }

  return (
    <div className="ss-wrap">
      <div className="ss-topbar">
        <div className="ss-meta-group">
          <span className="ss-stat-pill">{cueIndex + 1} / {totalCues}</span>
          <span className={`ss-stat-pill ${recordedIndices.size > 0 ? 'done' : ''}`}>
            <Icon name="mic" size={12} />已录 {recordedIndices.size}
          </span>
          <span className="ss-stat-pill local">仅存本机</span>
        </div>
        <div className="ss-toggle-group">
          <button type="button" className={`ss-chip-btn ${slowMode ? 'active' : ''}`} aria-pressed={slowMode} title="切换 0.75x 慢速原声" onClick={toggleSlowMode}>
            0.75x 慢听
          </button>
          <button type="button" className={`ss-chip-btn ${showCn ? 'active' : ''}`} aria-pressed={showCn} onClick={toggleShowCn}>
            <Icon name={showCn ? 'eye' : 'eyeOff'} size={13} />中译
          </button>
        </div>
      </div>

      <div className={`ss-card${isRecording ? ' is-recording' : ''}${hasRecording ? ' has-rec' : ''}`}>
        <div className="ss-card-head">
          <span className={`ss-card-status ${statusInfo.cls}`}>
            {isRecording && <span className="ss-rec-dot" />}
            {statusInfo.text}
          </span>
          <div className="ss-card-tools">
            <button type="button" className={hasNote ? 'active' : ''} title={hasNote ? '编辑笔记' : '添加笔记'} aria-label={hasNote ? '编辑笔记' : '添加笔记'} onClick={() => onOpenNote(cueIndex)}><Icon name="squarePen" size={15} /></button>
            <button type="button" className={isFavorite ? 'active' : ''} title={isFavorite ? '取消收藏' : '收藏句子'} aria-label="收藏句子" onClick={onToggleFavorite}><Icon name="star" size={15} fill={isFavorite ? 'currentColor' : 'none'} /></button>
            <button type="button" className={isInNotebook ? 'active' : ''} title="加入复习本" aria-label="加入复习本" onClick={onOpenNotebook}><Icon name="bookOpen" size={15} /></button>
          </div>
        </div>

        <div className="ss-cue-block">
          <div className="ss-en" style={{ fontSize: `${subtitleFontSize}px` }}>
            {cue && <ActiveCueWords tokens={tokens} cueIndex={cueIndex} clock={clock} onLookup={onLookup} />}
          </div>
          {cue?.cn && (cnVisible ? (
            <div className="ss-cn">{cue.cn}</div>
          ) : (
            <button type="button" className="ss-cn-hidden" onClick={() => setRevealCnOnce(true)}>
              <Icon name="eye" size={13} />点击查看中文释义
            </button>
          ))}
        </div>

        <div className="ss-stage">
          {isRecording && (
            <>
              <div className="ss-wave" aria-hidden="true">
                {waveLevels.map((lv, i) => (
                  <span key={i} className="ss-wave-bar" style={{ height: `${Math.round(lv * 32)}px` }} />
                ))}
              </div>
              <div className="ss-timer">{formatTimer(elapsedMs)}<small>上限 {MAX_RECORD_SEC}s</small></div>
              <button type="button" className="ss-record-btn stop" onClick={() => onToggleRecord(cueIndex)}>
                <span className="ss-stop-square" />停止录音
              </button>
            </>
          )}

          {!isRecording && !hasRecording && (
            <div className="ss-primary-row">
              <button type="button" className={`ss-sec-btn${isPlayingOriginal ? ' active' : ''}`} onClick={() => onToggleCuePlay(activeRate)}>
                <PlayerIcon name={isPlayingOriginal ? 'pause' : 'play'} size={15} />
                {isPlayingOriginal ? '暂停原声' : (slowMode ? '0.75x 原声' : '听原声')}
              </button>
              <button type="button" className="ss-record-btn" onClick={() => onToggleRecord(cueIndex)}>
                <Icon name="mic" size={17} />开始跟读
              </button>
            </div>
          )}

          {!isRecording && hasRecording && (
            <div className="ss-compare-panel">
              <div className="ss-compare-main">
                <button type="button" className={`ss-myrec-btn${isPlayingMyRec && !isComparing ? ' active' : ''}`} onClick={() => onPlayRecording(cueIndex)}>
                  <PlayerIcon name={isPlayingMyRec && !isComparing ? 'pause' : 'play'} size={14} />
                  {isPlayingMyRec && !isComparing ? '暂停录音' : `我的录音${recDuration ? ` ${formatSec(recDuration)}` : ''}`}
                </button>
                <button type="button" className={`ss-ab-btn${isComparing ? ' active' : ''}`} onClick={() => (isComparing ? onStopCompare() : onCompare(cueIndex, { rate: activeRate }))}>
                  <Icon name={isComparing ? 'pause' : 'repeat'} size={14} />
                  {isComparing ? (comparePhase === 'original' ? '原声中…停' : comparePhase === 'mine' ? '跟读中…停' : '停止对比') : '原声对比'}
                </button>
              </div>
              <div className="ss-rec-sub-actions">
                <button type="button" className={`ss-sub-btn${isPlayingOriginal ? ' active' : ''}`} onClick={() => onToggleCuePlay(activeRate)}>
                  <PlayerIcon name={isPlayingOriginal ? 'pause' : 'play'} size={13} />
                  {isPlayingOriginal ? '暂停' : (slowMode ? '0.75x原声' : '听原声')}
                </button>
                <button type="button" className="ss-sub-btn rerecord" onClick={() => onToggleRecord(cueIndex)}>
                  <Icon name="mic" size={13} />重新跟读
                </button>
                <button type="button" className="ss-sub-btn danger" title="删除本句录音" aria-label="删除本句录音" onClick={() => onDeleteRecording(cueIndex)}>
                  <Icon name="trash2" size={14} />
                </button>
              </div>
            </div>
          )}

          {recordingError && <div className="ss-error-banner" role="alert">{recordingError}</div>}
        </div>

        <div className="ss-nav-bar">
          <button type="button" className="ss-nav-btn" disabled={cueIndex <= 0} onClick={() => onMoveCue(-1, activeRate)}>
            <PlayerIcon name="chevLeft" size={15} />上一句
          </button>
          <button type="button" className="ss-nav-btn next" disabled={cueIndex >= totalCues - 1} onClick={() => onMoveCue(1, activeRate)}>
            下一句<PlayerIcon name="chevRight" size={15} />
          </button>
        </div>
      </div>

      {totalCues > 0 && (
        <div className="ss-dots-panel">
          <div className="ss-dots-head">
            <span>整集跟读进度（点击跳句）</span>
            <span>绿色表示已录</span>
          </div>
          <div className="ss-dots-list" ref={dotsRef}>
            {Array.from({ length: totalCues }, (_, i) => (
              <button
                key={i} type="button"
                className={`ss-dot-btn${recordedIndices.has(i) ? ' recorded' : ''}${i === cueIndex ? ' active' : ''}`}
                aria-label={`跳至第 ${i + 1} 句${recordedIndices.has(i) ? '（已录）' : ''}`}
                onClick={() => onSelectCue(i)}
              >{i + 1}</button>
            ))}
          </div>
        </div>
      )}

      <div className="ss-kbd-row">
        <span><kbd>R</kbd> 录音/停止</span>
        <span><kbd>Space</kbd> 播/停原声</span>
        <span><kbd>S</kbd> 切换0.75x</span>
        <span><kbd>P</kbd> 播我的录音</span>
        <span><kbd>C</kbd> 原声对比</span>
        <span><kbd>←</kbd><kbd>→</kbd> 切句</span>
      </div>
    </div>
  )
})

export default ShadowingStudio
