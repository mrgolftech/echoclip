import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import api from '../services/api'
import { playWordAudio } from '../lib/media-utils.js'
import { Icon } from './Icons.jsx'
import { clearClipsResume } from '../lib/navigation.js'
import ContextClipsModal from './ContextClipsModal.jsx'
import './VocabSession.css'

const MODE_KEY = 'echoclip_vocab_session_mode'

function buildOptions(item) {
  const arr = [item.meaning, ...(item.distractors || [])].filter(Boolean).slice(0, 4)
  let seed = (item.word?.length || 3) * 97 + (item.episode || 1) * 31
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647
    const j = seed % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export default function VocabSession({
  deckId, deckTitle, initialItems, initialProgress = null, onProgressChange, onExit, onRestart,
}) {
  const audioRef = useRef(null)
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem(MODE_KEY) === 'mcq' ? 'mcq' : 'recall' } catch { return 'recall' }
  })
  const [queue, setQueue] = useState(() => initialProgress?.queue || initialItems || [])
  const [cursor, setCursor] = useState(() => Number(initialProgress?.cursor || 0))
  const [revealed, setRevealed] = useState(() => Boolean(initialProgress?.revealed))
  const [pickedOpt, setPickedOpt] = useState(() => initialProgress?.pickedOpt ?? null)
  const [capHint, setCapHint] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [clipsModal, setClipsModal] = useState({ open: false, term: '', singleClip: null })
  const [stats, setStats] = useState(() => initialProgress?.stats || { reviewed: 0, known: 0, forgotWords: [] })
  const restoredCursorRef = useRef(initialProgress ? Number(initialProgress.cursor || 0) : -1)
  const openWordClips = useCallback((word) => {
    setClipsModal({ open: true, term: String(word || ''), singleClip: null })
  }, [])
  const openSentencePreview = useCallback((episode, subIndex) => {
    if (!episode || !Number.isInteger(subIndex)) return
    setClipsModal({ open: true, term: '', singleClip: { episode, subIndex } })
  }, [])
  const closeClipsModal = useCallback(() => {
    setClipsModal({ open: false, term: '', singleClip: null })
  }, [])
  const modalOpen = clipsModal.open

  const item = queue[cursor] || null
  const isDone = cursor >= queue.length

  useEffect(() => { clearClipsResume() }, [])

  useEffect(() => {
    onProgressChange?.({ deckId, deckTitle, queue, cursor, revealed, pickedOpt, stats })
  }, [deckId, deckTitle, queue, cursor, revealed, pickedOpt, stats, onProgressChange])

  const changeMode = (next) => {
    setMode(next)
    if (next === 'mcq' && pickedOpt === null) setRevealed(false)
    try { localStorage.setItem(MODE_KEY, next) } catch {}
  }

  useEffect(() => {
    if (restoredCursorRef.current === cursor) {
      restoredCursorRef.current = -1
    } else {
      setRevealed(false)
      setPickedOpt(null)
      setCapHint('')
    }
    if (item?.word && !modalOpen) {
      playWordAudio(item.word, audioRef, 'us')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- do not reset revealed/pickedOpt when closing clips modal
  }, [cursor, item?.word])

  const options = useMemo(() => (item ? buildOptions(item) : []), [item])

  const recordAndAdvance = useCallback(async (action) => {
    if (!item || submitting) return
    setSubmitting(true)
    try {
      await api.submitVocabReview({ word: item.word, video_id: item.video_id, action, mode: 'recall' })
    } catch {}
    setStats((s) => ({
      reviewed: s.reviewed + 1,
      known: s.known + (action === 'known' || action === 'mastered' ? 1 : 0),
      forgotWords: action === 'forgot' && !s.forgotWords.includes(item.word)
        ? [...s.forgotWords, item.word]
        : s.forgotWords,
    }))
    if (action === 'forgot' && !item._requeued) {
      setQueue((q) => [...q, { ...item, _requeued: true }])
    }
    setSubmitting(false)
    setCursor((c) => c + 1)
  }, [item, submitting])

  const handleMcqPick = (opt) => {
    if (pickedOpt !== null || !item) return
    setPickedOpt(opt)
    setRevealed(true)
    const ok = opt === item.meaning
    if (!ok && !item._requeued) {
      setQueue((q) => [...q, { ...item, _requeued: true }])
    }
    api.submitVocabReview({ word: item.word, video_id: item.video_id, action: ok ? 'known' : 'forgot', mode: 'mcq' })
      .then((res) => {
        const reason = res?.data?.capped_reason
        if (reason === 'mcq_cap') setCapHint('选义快刷最高巩固至 Lv.2（熟悉中），切「回忆自测」答对即可晋级已掌握')
        else if (reason === 'same_day') setCapHint('今日已巩固升级过，明天复现后再继续晋级')
      })
      .catch(() => {})
    setStats((s) => ({
      reviewed: s.reviewed + 1,
      known: s.known + (ok ? 1 : 0),
      forgotWords: !ok && !s.forgotWords.includes(item.word) ? [...s.forgotWords, item.word] : s.forgotWords,
    }))
  }

  useEffect(() => {
    if (isDone || modalOpen) return undefined
    const onKey = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return
      if (mode === 'recall') {
        if (!revealed && (e.code === 'Space' || e.key === 'Enter')) { e.preventDefault(); setRevealed(true); return }
        if (revealed) {
          if (e.key === '1') { e.preventDefault(); recordAndAdvance('forgot') }
          else if (e.key === '2') { e.preventDefault(); recordAndAdvance('fuzzy') }
          else if (e.key === '3' || e.code === 'Space') { e.preventDefault(); recordAndAdvance('known') }
          else if (e.key === '4') { e.preventDefault(); recordAndAdvance('mastered') }
        }
      } else if (pickedOpt !== null && (e.code === 'Space' || e.key === 'Enter')) {
        e.preventDefault(); setCursor((c) => c + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isDone, modalOpen, mode, revealed, pickedOpt, recordAndAdvance])

  if (isDone) {
    const acc = stats.reviewed > 0 ? Math.round((stats.known / stats.reviewed) * 100) : 100
    return (
      <div className="vs-wrap">
        <div className="vs-summary">
          <span className="vs-badge is-review"><Icon name="check" size={13} /> 本组背词完成</span>
          <h2>{deckTitle} · 打卡成功</h2>
          <div className="vs-summary-stats">
            <div className="vs-summary-stat"><strong>{stats.reviewed}</strong><span>本组学习次数</span></div>
            <div className="vs-summary-stat"><strong>{acc}%</strong><span>记忆准确度</span></div>
            <div className="vs-summary-stat"><strong>{stats.forgotWords.length}</strong><span>需巩固词数</span></div>
          </div>
          {stats.forgotWords.length > 0 && (
            <div className="vs-audio-row">
              {stats.forgotWords.map((w) => (
                <button key={w} type="button" className="vs-audio-pill" onClick={() => openWordClips(w)}>
                  <Icon name="film" size={13} /><span>{w}</span>
                </button>
              ))}
            </div>
          )}
          <div className="vs-summary-actions">
            <button type="button" className="vs-primary-btn" onClick={onRestart}>再来一组</button>
            <button type="button" className="vs-secondary-btn" onClick={onExit}>返回词书</button>
          </div>
        </div>
        <ContextClipsModal open={clipsModal.open} term={clipsModal.term} singleClip={clipsModal.singleClip} onClose={closeClipsModal} />
      </div>
    )
  }

  const pct = queue.length > 0 ? Math.round((cursor / queue.length) * 100) : 0
  const hasClipStats = Number.isFinite(item.clip_episode_count)
  const clipEpCount = hasClipStats ? Number(item.clip_episode_count) : Number(item.episode_count || 0)
  const clipTotal = Number.isFinite(item.clip_count) ? Number(item.clip_count) : 0
  const clipCountLabel = clipEpCount > 0
    ? (clipTotal > 0 ? `${clipEpCount} 集 · ${clipTotal > 40 ? '40+' : clipTotal} 条切片连播` : `${clipEpCount} 集切片连播`)
    : '检索切片'
  const epMetaLabel = hasClipStats
    ? (clipEpCount > 0 ? `原声命中 ${clipEpCount} 集 · EP ${item.episode}` : `词表收录 ${item.episode_count} 集 · EP ${item.episode}`)
    : `出现在 ${item.episode_count} 集视频 · EP ${item.episode}`

  return (
    <div className="vs-wrap">
      <div className="vs-topbar">
        <button type="button" className="vs-back-btn" onClick={onExit}><Icon name="arrowLeft" size={15} /><span>{deckTitle}</span></button>
        <div className="vs-mode-seg" role="tablist" aria-label="记忆方式">
          <button type="button" className={mode === 'recall' ? 'active' : ''} onClick={() => changeMode('recall')}>回忆自测</button>
          <button type="button" className={mode === 'mcq' ? 'active' : ''} onClick={() => changeMode('mcq')}>选义快刷</button>
        </div>
      </div>

      <div className="vs-progress-row">
        <div className="vs-progress-track"><div className="vs-progress-fill" style={{ width: `${pct}%` }} /></div>
        <span className="vs-progress-text">{cursor + 1} / {queue.length}</span>
      </div>

      <article className="vs-card">
        <div className="vs-card-meta">
          <div className="vs-badges">
            <span className={`vs-badge ${item.kind === 'review' ? 'is-review' : 'is-new'}`}>{item.kind === 'review' ? '复习巩固' : '新词学习'}</span>
            {item.type && <span className="vs-badge">{item.type}</span>}
          </div>
          <span className="vs-ep-meta">{epMetaLabel}</span>
        </div>

        <div className="vs-word-hero">
          <h2>{item.word}</h2>
          <div className="vs-audio-row">
            <button type="button" className="vs-audio-pill" onClick={() => playWordAudio(item.word, audioRef, 'us')}>
              <Icon name="volume2" size={14} /><span>美音{item.phonetic ? ` ${item.phonetic}` : ''}</span>
            </button>
            <button type="button" className="vs-audio-pill" onClick={() => playWordAudio(item.word, audioRef, 'uk')}>
              <Icon name="volume2" size={14} /><span>英音</span>
            </button>
          </div>
        </div>

        <button type="button" className="vs-clips-btn" onClick={() => openWordClips(item.word)}>
          <span className="vs-clips-btn-left">
            <Icon name="film" size={16} />
            <span>原声视频语境 · {clipCountLabel}</span>
          </span>
          <Icon name="chevronRight" size={16} />
        </button>

        {mode === 'mcq' && (
          <div className="vs-mcq-list">
            {options.map((opt) => {
              const cls = pickedOpt === null
                ? ''
                : opt === item.meaning
                  ? ' correct'
                  : opt === pickedOpt
                    ? ' wrong'
                    : ''
              return (
                <button key={opt} type="button" disabled={pickedOpt !== null} className={'vs-mcq-opt' + cls} onClick={() => handleMcqPick(opt)}>
                  {opt}
                </button>
              )
            })}
          </div>
        )}

        {mode === 'recall' && !revealed && (
          <button type="button" className="vs-reveal-btn" onClick={() => setRevealed(true)}>显示释义与原句语境（Space）</button>
        )}

        {revealed && (
          <div className="vs-answer-box">
            <p className="vs-meaning">{item.meaning || '暂无释义'}</p>
            {item.example_en && (
              <div className="vs-example">
                <p className="vs-ex-en">{item.example_en}</p>
                {item.example_cn && <p className="vs-ex-cn">{item.example_cn}</p>}
                {Number.isInteger(item.sub_index) && item.episode ? (
                  <button
                    type="button"
                    className="vs-ex-link"
                    onClick={() => openSentencePreview(item.episode, item.sub_index)}
                  >
                    <Icon name="play" size={12} />
                    <span>弹窗预览 EP {item.episode} 原句视频</span>
                  </button>
                ) : null}
              </div>
            )}
            {capHint && <p className="vs-cap-hint">{capHint}</p>}
          </div>
        )}

        {mode === 'recall' && revealed && (
          <div className="vs-rate-grid">
            <button type="button" disabled={submitting} className="vs-rate-btn forgot" onClick={() => recordAndAdvance('forgot')}><span>忘记</span><small>本轮重考 (1)</small></button>
            <button type="button" disabled={submitting} className="vs-rate-btn fuzzy" onClick={() => recordAndAdvance('fuzzy')}><span>模糊</span><small>明天复习 (2)</small></button>
            <button type="button" disabled={submitting} className="vs-rate-btn known" onClick={() => recordAndAdvance('known')}><span>认识</span><small>正常巩固 (3)</small></button>
            <button type="button" disabled={submitting} className="vs-rate-btn mastered" onClick={() => recordAndAdvance('mastered')}><span>太简单</span><small>直接标熟 (4)</small></button>
          </div>
        )}

        {mode === 'mcq' && pickedOpt !== null && (
          <button type="button" className="vs-next-btn" onClick={() => setCursor((c) => c + 1)}>下一词（Enter / Space）</button>
        )}
      </article>

      <ContextClipsModal open={clipsModal.open} term={clipsModal.term} singleClip={clipsModal.singleClip} onClose={closeClipsModal} />
    </div>
  )
}
