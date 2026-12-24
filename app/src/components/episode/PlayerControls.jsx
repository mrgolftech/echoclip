import { memo } from 'react'
import { SPEED_MENU_RATES, formatPlaybackTime } from '../../lib/episode-player.js'
import { useClockValue } from '../../lib/playback-clock.js'
import { Icon } from '../Icons.jsx'
import { PlayerIcon } from './EpisodeIcons.jsx'

export const PlayerProgressBar = memo(function PlayerProgressBar({
  clock, duration, fallbackDuration, abRange, abPoints, isFullscreen,
  onSeekPct, onToggleFullscreen, onInteract,
}) {
  const currentTime = useClockValue(clock)
  const progress = duration > 0 ? Math.min((currentTime / duration) * 100, 100) : 0
  return (
    <div className="custom-controls" onClickCapture={onInteract}>
      <span className="time-text">{formatPlaybackTime(currentTime)}</span>
      <div className="progress-bar" onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        onSeekPct(Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1))
      }}>
        {duration > 0 && abRange && <div className="progress-ab-range" style={{ left: `${(abRange[0] / duration) * 100}%`, width: `${Math.max(((abRange[1] - abRange[0]) / duration) * 100, 1)}%` }} />}
        {duration > 0 && abPoints.length === 1 && <span className="progress-ab-marker" style={{ left: `${(abPoints[0] / duration) * 100}%` }} />}
        <div className="progress-fill" style={{ width: `${progress}%` }}><span className="progress-thumb" /></div>
      </div>
      <span className="time-text">{duration ? formatPlaybackTime(duration) : fallbackDuration || '--:--'}</span>
      <button type="button" className="fullscreen-control" onClick={onToggleFullscreen} title={isFullscreen ? '退出全屏' : '全屏播放'} aria-label={isFullscreen ? '退出全屏' : '全屏播放'}><PlayerIcon name="fullscreen" size={14} /></button>
    </div>
  )
})

export const CueProgressBar = memo(function CueProgressBar({ clock, cue, variant = 'inline', idx, onSeekTime }) {
  const pct = useClockValue(clock, (t) => {
    const s = Number(cue?.start), e = Number(cue?.end)
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0
    return Math.round(Math.min(Math.max(((t - s) / (e - s)) * 100, 0), 100) * 2) / 2
  })
  if (variant === 'card') {
    const s = Number(cue?.start), e = Number(cue?.end), d = e > s ? e - s : 0
    return (
      <div className="current-cue-progress" role="progressbar" aria-label="当前句子播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(pct)} onClick={(ev) => {
        if (!d || !onSeekTime) return
        const r = ev.currentTarget.getBoundingClientRect()
        onSeekTime(s + Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1) * d)
      }}>
        <span className="current-cue-progress-track"><span className="current-cue-progress-fill" style={{ width: `${pct}%` }} /></span>
      </div>
    )
  }
  return (
    <div className="transcript-item-progress" aria-label={`第${idx + 1}句播放进度`} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(pct)}>
      <span className="transcript-item-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  )
})

export const PlayerToolbar = memo(function PlayerToolbar({
  isPlaying, abPointsLength, singleLoop, pauseAtEnd, studyMode,
  playbackRate, showSpeedMenu, videoHidden, isFullscreen,
  onMoveCue, onTogglePlay, onMarkAb, onToggleSingleLoop, onTogglePauseAtEnd,
  onToggleIntensive, onToggleSpeedMenu, onSelectRate, onToggleVideoHidden, onToggleFullscreen,
}) {
  return (
    <div className="player-toolbar">
      <div className="toolbar-group toolbar-transport-group">
        <button type="button" className="toolbar-button transport-button" onClick={() => onMoveCue(-1)} title="上一句"><span className="transport-icon"><PlayerIcon name="skipBack" size={17} /></span><span>上一句</span></button>
        <button type="button" className="toolbar-button transport-button play-button" onClick={onTogglePlay} title={isPlaying ? '暂停' : '播放'}><span className="play-icon"><PlayerIcon name={isPlaying ? 'pause' : 'play'} size={18} /></span><span>{isPlaying ? '暂停' : '播放'}</span></button>
        <button type="button" className="toolbar-button transport-button" onClick={() => onMoveCue(1)} title="下一句"><span className="transport-icon"><PlayerIcon name="skipForward" size={17} /></span><span>下一句</span></button>
      </div>
      <span className="toolbar-divider" />
      <div className="toolbar-group toolbar-loop-group">
        <button type="button" className={`toolbar-button ${abPointsLength > 0 ? 'selected' : ''}`} onClick={onMarkAb} title={abPointsLength === 0 ? '设置 A 点开始 A/B 复读' : abPointsLength === 1 ? '设置 B 点开启复读' : '点击退出 A/B 复读'}><PlayerIcon name="ab" size={17} /><span>{abPointsLength === 0 ? 'A/B复读' : abPointsLength === 1 ? '设B点' : '退出A-B'}</span></button>
        <button type="button" className={`toolbar-button ${singleLoop ? 'selected' : ''}`} onClick={onToggleSingleLoop} title="单句循环"><PlayerIcon name="loop" size={17} /><span>单句循环</span></button>
        <button type="button" className={`toolbar-button ${pauseAtEnd ? 'selected' : ''}`} onClick={onTogglePauseAtEnd} title="句尾停顿"><PlayerIcon name="pauseEnd" size={17} /><span>句尾停顿</span></button>
        <button type="button" className={`toolbar-button mobile-intensive-button ${studyMode === 'intensive' ? 'selected' : ''}`} onClick={onToggleIntensive} title={studyMode === 'intensive' ? '切回字幕' : '切换精讲'}><Icon name="headphones" size={17} /><span>{studyMode === 'intensive' ? '字幕' : '精讲'}</span></button>
      </div>
      <span className="toolbar-divider" />
      <div className="toolbar-group toolbar-side-group">
        <div className="speed-control">
          <button type="button" className={`toolbar-button ${showSpeedMenu || playbackRate !== 1 ? 'selected' : ''}`} onClick={onToggleSpeedMenu} title="播放倍速" aria-expanded={showSpeedMenu}><PlayerIcon name="speed" size={17} /><span>{playbackRate === 1 ? '倍速' : `${playbackRate}x`}</span></button>
          {showSpeedMenu && <div className="speed-menu" role="menu">{SPEED_MENU_RATES.map((r) => <button type="button" role="menuitem" key={r} className={playbackRate === r ? 'active' : ''} onClick={() => onSelectRate(r)}>{r === 1 ? '正常' : `${r}x`}</button>)}</div>}
        </div>
        <button type="button" className={`toolbar-button ${videoHidden ? 'selected' : ''}`} onClick={onToggleVideoHidden} title={videoHidden ? '显示画面' : '纯音频盲听'}><Icon name={videoHidden ? 'eye' : 'eyeOff'} size={17} /><span>{videoHidden ? '显画面' : '盲听'}</span></button>
        <button type="button" className={`toolbar-button ${isFullscreen ? 'selected' : ''}`} onClick={onToggleFullscreen} title={isFullscreen ? '退出全屏' : '全屏'}><PlayerIcon name="fullscreen" size={17} filled /><span>{isFullscreen ? '退出' : '全屏'}</span></button>
      </div>
    </div>
  )
})
