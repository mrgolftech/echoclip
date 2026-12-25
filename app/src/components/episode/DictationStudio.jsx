import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../Icons.jsx'
import { PlayerIcon } from './EpisodeIcons.jsx'
import {
  buildChunkChallenge,
  isWordMatch,
  parseCueSlots,
  playFeedbackTone,
  readDictationPrefs,
  writeDictationPrefs,
} from '../../lib/dictation-engine.js'
import './DictationStudio.css'

const DictationStudio = memo(function DictationStudio({
  cue, cueIndex, totalCues, transcript, vocabWords, dictatedCount, isCueDictated,
  onMarkCueDictated, onPlayCue, onPlayCueSlow, onPlayWordSlice, onMoveCue,
  onLookupWord, onAddWordToNotebook,
}) {
  const [prefs, setPrefs] = useState(readDictationPrefs)
  const [values, setValues] = useState({})
  const [statusMap, setStatusMap] = useState({}) // 'solved' | 'revealed'
  const [wrongSlot, setWrongSlot] = useState(-1)
  const [activeSlot, setActiveSlot] = useState(-1)
  const [chunkStep, setChunkStep] = useState(0)
  const [chunkUsedIds, setChunkUsedIds] = useState([])
  const [chunkRevealedSet, setChunkRevealedSet] = useState(() => new Set())
  const [wrongChunkId, setWrongChunkId] = useState('')
  const [showCnPeek, setShowCnPeek] = useState(false)
  const [passed, setPassed] = useState(false)
  const [combo, setCombo] = useState(0)
  const [mistakes, setMistakes] = useState({})
  const [showMistakes, setShowMistakes] = useState(false)

  const inputRefs = useRef({})
  const autoNextTimerRef = useRef(null)
  const shakeTimerRef = useRef(null)

  const updatePref = useCallback((patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      writeDictationPrefs(next)
      return next
    })
  }, [])

  const slots = useMemo(() => parseCueSlots(cue, vocabWords), [cue, vocabWords])
  const editableIndices = useMemo(() => {
    if (prefs.inputMode === 'keywords') return slots.filter((s) => s.isKeyword).map((s) => s.idx)
    return slots.filter((s) => s.isWord).map((s) => s.idx)
  }, [prefs.inputMode, slots])

  const chunkChallenge = useMemo(
    () => buildChunkChallenge(slots, transcript, cueIndex),
    [slots, transcript, cueIndex]
  )

  const clearTimers = useCallback(() => {
    if (autoNextTimerRef.current) { window.clearTimeout(autoNextTimerRef.current); autoNextTimerRef.current = null }
    if (shakeTimerRef.current) { window.clearTimeout(shakeTimerRef.current); shakeTimerRef.current = null }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  // Reset sentence progress when cue or inputMode changes
  useEffect(() => {
    clearTimers()
    setValues({})
    setStatusMap({})
    setWrongSlot(-1)
    setChunkStep(0)
    setChunkUsedIds([])
    setChunkRevealedSet(new Set())
    setWrongChunkId('')
    setShowCnPeek(false)
    setPassed(false)
    const first = editableIndices[0] ?? -1
    setActiveSlot(first)
    if (prefs.inputMode !== 'chunks' && first >= 0) {
      window.setTimeout(() => { inputRefs.current[first]?.focus() }, 30)
    }
  }, [cueIndex, cue?.text, prefs.inputMode, editableIndices, clearTimers])

  const recordMistake = useCallback((word) => {
    const clean = String(word || '').replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '')
    if (!clean || clean.length < 2) return
    const key = clean.toLowerCase()
    setMistakes((prev) => ({
      ...prev,
      [key]: { word: prev[key]?.word || clean, count: (prev[key]?.count || 0) + 1 },
    }))
  }, [])

  const triggerPass = useCallback(() => {
    setPassed(true)
    playFeedbackTone('pass', prefs.soundOn)
    onMarkCueDictated?.(cueIndex)
    if (prefs.autoNextOnPass && cueIndex < totalCues - 1) {
      clearTimers()
      autoNextTimerRef.current = window.setTimeout(() => {
        autoNextTimerRef.current = null
        onMoveCue?.(1)
      }, 1150)
    }
  }, [clearTimers, cueIndex, onMarkCueDictated, onMoveCue, prefs.autoNextOnPass, prefs.soundOn, totalCues])

  const focusNextPending = useCallback((fromIdx, nextStatus) => {
    const pos = editableIndices.indexOf(fromIdx)
    const after = editableIndices.slice(pos + 1).find((i) => !nextStatus[i])
    const fallback = editableIndices.find((i) => !nextStatus[i])
    const target = after !== undefined ? after : fallback
    if (target !== undefined) {
      setActiveSlot(target)
      window.setTimeout(() => { inputRefs.current[target]?.focus() }, 15)
    } else {
      triggerPass()
    }
  }, [editableIndices, triggerPass])

  const checkSlot = useCallback((slotIdx, rawVal) => {
    const slot = slots[slotIdx]
    if (!slot || statusMap[slotIdx]) return
    const val = (rawVal ?? values[slotIdx] ?? '').trim()
    if (!val) return
    if (isWordMatch(val, slot)) {
      const nextStatus = { ...statusMap, [slotIdx]: 'solved' }
      setStatusMap(nextStatus)
      setValues((v) => ({ ...v, [slotIdx]: slot.core }))
      setWrongSlot(-1)
      setCombo((c) => c + 1)
      playFeedbackTone('word', prefs.soundOn)
      focusNextPending(slotIdx, nextStatus)
    } else {
      setCombo(0)
      setWrongSlot(slotIdx)
      recordMistake(slot.core)
      playFeedbackTone('wrong', prefs.soundOn)
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = window.setTimeout(() => setWrongSlot(-1), 360)
    }
  }, [focusNextPending, prefs.soundOn, recordMistake, slots, statusMap, values])

  const hintCurrent = useCallback(() => {
    if (passed) return
    if (prefs.inputMode === 'chunks') {
      const target = chunkChallenge.targets[chunkStep]
      if (!target) return
      const nextStep = chunkStep + 1
      setChunkUsedIds((prev) => [...prev, target.id])
      setChunkRevealedSet((prev) => new Set([...prev, target.id]))
      setChunkStep(nextStep)
      setCombo(0)
      recordMistake(target.coreWord)
      if (nextStep >= chunkChallenge.targets.length) triggerPass()
      return
    }
    const targetIdx = activeSlot >= 0 && !statusMap[activeSlot]
      ? activeSlot
      : editableIndices.find((i) => !statusMap[i])
    if (targetIdx === undefined) return
    const slot = slots[targetIdx]
    if (!slot) return
    const curVal = String(values[targetIdx] || '')
    const revealLen = Math.min(slot.core.length, Math.max(1, curVal.length + 1))
    const prefix = slot.core.slice(0, revealLen)
    setValues((v) => ({ ...v, [targetIdx]: prefix }))
    setActiveSlot(targetIdx)
    window.setTimeout(() => { inputRefs.current[targetIdx]?.focus() }, 15)
  }, [activeSlot, chunkChallenge.targets, chunkStep, editableIndices, passed, prefs.inputMode, recordMistake, slots, statusMap, triggerPass, values])

  const revealCurrent = useCallback(() => {
    if (passed) return
    if (prefs.inputMode === 'chunks') { hintCurrent(); return }
    const targetIdx = activeSlot >= 0 && !statusMap[activeSlot]
      ? activeSlot
      : editableIndices.find((i) => !statusMap[i])
    if (targetIdx === undefined) return
    const slot = slots[targetIdx]
    if (!slot) return
    const nextStatus = { ...statusMap, [targetIdx]: 'revealed' }
    setStatusMap(nextStatus)
    setValues((v) => ({ ...v, [targetIdx]: slot.core }))
    setCombo(0)
    recordMistake(slot.core)
    focusNextPending(targetIdx, nextStatus)
  }, [activeSlot, editableIndices, focusNextPending, hintCurrent, passed, prefs.inputMode, recordMistake, slots, statusMap])

  const playCurrentTargetWord = useCallback(() => {
    if (prefs.inputMode === 'chunks') {
      const target = chunkChallenge.targets[chunkStep]
      if (target) onPlayWordSlice?.(target.start, target.end, target.coreWord)
      return
    }
    const targetIdx = activeSlot >= 0 && !statusMap[activeSlot]
      ? activeSlot
      : editableIndices.find((i) => !statusMap[i])
    const slot = targetIdx !== undefined ? slots[targetIdx] : null
    if (slot) onPlayWordSlice?.(slot.start, slot.end, slot.core)
  }, [activeSlot, chunkChallenge.targets, chunkStep, editableIndices, onPlayWordSlice, prefs.inputMode, slots, statusMap])

  const handleChunkPick = useCallback((item) => {
    if (passed || chunkUsedIds.includes(item.id)) return
    const expected = chunkChallenge.targets[chunkStep]
    if (!expected) return
    if (!item.distractor && item.text.toLowerCase() === expected.text.toLowerCase()) {
      const nextStep = chunkStep + 1
      setChunkUsedIds((prev) => [...prev, item.id])
      setChunkStep(nextStep)
      setWrongChunkId('')
      setCombo((c) => c + 1)
      playFeedbackTone('word', prefs.soundOn)
      if (nextStep >= chunkChallenge.targets.length) triggerPass()
    } else {
      setCombo(0)
      setWrongChunkId(item.id)
      recordMistake(expected.coreWord)
      playFeedbackTone('wrong', prefs.soundOn)
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = window.setTimeout(() => setWrongChunkId(''), 360)
    }
  }, [chunkChallenge.targets, chunkStep, chunkUsedIds, passed, prefs.soundOn, recordMistake, triggerPass])

  const handleSlotChange = (slotIdx, raw) => {
    if (statusMap[slotIdx]) return
    if (/\s$/.test(raw) && raw.trim()) {
      checkSlot(slotIdx, raw.trim())
      return
    }
    setValues((v) => ({ ...v, [slotIdx]: raw.replace(/\s+/g, '') }))
    if (wrongSlot === slotIdx) setWrongSlot(-1)
  }

  const handleSlotKeyDown = (slotIdx, e) => {
    if (e.key === 'Tab') { e.preventDefault(); onPlayCue?.(); return }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (passed) { clearTimers(); onMoveCue?.(1); return }
      checkSlot(slotIdx)
      return
    }
    if (e.key === ' ' || e.code === 'Space') {
      e.preventDefault()
      if ((values[slotIdx] || '').trim()) checkSlot(slotIdx)
      return
    }
    if (e.key === 'Backspace' && !(values[slotIdx] || '')) {
      const pos = editableIndices.indexOf(slotIdx)
      const prevIdx = editableIndices.slice(0, pos).reverse().find((i) => !statusMap[i])
      if (prevIdx !== undefined) {
        e.preventDefault()
        setActiveSlot(prevIdx)
        inputRefs.current[prevIdx]?.focus()
      }
      return
    }
    if (e.altKey && (e.key === 'h' || e.key === 'H')) { e.preventDefault(); hintCurrent(); return }
    if (e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); revealCurrent(); return }
    if (e.altKey && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); playCurrentTargetWord(); return }
  }

  useEffect(() => {
    const onGlobalKey = (e) => {
      const tag = e.target?.tagName
      if (passed && e.key === 'Enter' && tag !== 'TEXTAREA') {
        e.preventDefault(); clearTimers(); onMoveCue?.(1); return
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Tab') { e.preventDefault(); onPlayCue?.() }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [passed, clearTimers, onMoveCue, onPlayCue])

  const mistakeList = useMemo(
    () => Object.values(mistakes).sort((a, b) => b.count - a.count),
    [mistakes]
  )
  const editableSet = useMemo(() => new Set(editableIndices), [editableIndices])

  if (!cue) return null

  return (
    <div className="ds-wrap">
      <div className="ds-topbar">
        <div className="ds-mode-group">
          <div className="ds-seg" role="tablist" aria-label="练习题干">
            <button type="button" className={prefs.promptMode === 'listen' ? 'active' : ''} onClick={() => updatePref({ promptMode: 'listen' })}>听写</button>
            <button type="button" className={prefs.promptMode === 'translate' ? 'active' : ''} onClick={() => updatePref({ promptMode: 'translate' })}>中译英</button>
          </div>
          <div className="ds-seg" role="tablist" aria-label="输入方式">
            <button type="button" className={prefs.inputMode === 'slots' ? 'active' : ''} onClick={() => updatePref({ inputMode: 'slots' })}>全句敲打</button>
            <button type="button" className={prefs.inputMode === 'keywords' ? 'active' : ''} onClick={() => updatePref({ inputMode: 'keywords' })}>核心词</button>
            <button type="button" className={prefs.inputMode === 'chunks' ? 'active' : ''} onClick={() => updatePref({ inputMode: 'chunks' })}>词块拼句</button>
          </div>
        </div>
        <div className="ds-stats-group">
          <span className="ds-stat-pill" title="本集已通关句数">进度 {dictatedCount}/{totalCues}</span>
          {combo >= 2 && <span className="ds-stat-pill combo"><Icon name="flame" size={13} />{combo} 连击</span>}
          {mistakeList.length > 0 && (
            <button type="button" className="ds-stat-pill mistakes" onClick={() => setShowMistakes((v) => !v)}>
              错词 {mistakeList.length}
            </button>
          )}
          <button type="button" className={`ds-icon-toggle${prefs.soundOn ? ' active' : ''}`} title={prefs.soundOn ? '关闭反馈音效' : '开启反馈音效'} aria-label="切换反馈音效" onClick={() => updatePref({ soundOn: !prefs.soundOn })}>
            <Icon name="volume2" size={15} />
          </button>
        </div>
      </div>

      <div className={`ds-card${passed ? ' passed' : ''}`}>
        <div className="ds-cue-head">
          <div className="ds-cue-meta">
            <span>第 {cueIndex + 1} / {totalCues} 句</span>
            {(passed || isCueDictated) && <span className="ds-pass-badge"><Icon name="check" size={12} />已通关</span>}
          </div>
          <div className="ds-audio-bar">
            <button type="button" className="ds-audio-btn primary" onClick={onPlayCue} title="重播本句 (Tab)"><PlayerIcon name="play" size={14} /><span>播本句</span></button>
            <button type="button" className="ds-audio-btn" onClick={onPlayCueSlow} title="0.75x 慢速播放本句"><span>0.75x 慢听</span></button>
            {!passed && (
              <button type="button" className="ds-audio-btn word-slow" onClick={playCurrentTargetWord} title="单独慢播当前词原声 (Alt+W)">
                <Icon name="headphones" size={14} /><span>听这词</span>
              </button>
            )}
          </div>
        </div>

        {(prefs.promptMode === 'translate' || showCnPeek) && cue.cn && (
          <div className={`ds-prompt-cn${prefs.promptMode === 'listen' ? ' muted' : ''}`}>{cue.cn}</div>
        )}

        {prefs.inputMode === 'chunks' ? (
          <div className="ds-chunks-stage">
            <div className="ds-chunks-answer">
              {chunkStep === 0
                ? <span className="ds-chunks-placeholder">按听到的顺序点击下方词块拼出句子…</span>
                : chunkChallenge.targets.slice(0, chunkStep).map((item) => (
                  <span key={item.id} className={`ds-chunk-placed${chunkRevealedSet.has(item.id) ? ' revealed' : ''}`}>{item.text}</span>
                ))}
            </div>
            {!passed && (
              <div className="ds-chunks-pool">
                {chunkChallenge.pool.map((item) => {
                  const used = chunkUsedIds.includes(item.id)
                  return (
                    <button
                      type="button"
                      key={item.id}
                      disabled={used}
                      className={`ds-chunk-btn${used ? ' used' : ''}${wrongChunkId === item.id ? ' wrong' : ''}`}
                      onClick={() => handleChunkPick(item)}
                    >
                      {item.text}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="ds-slots-area">
            {slots.map((slot) => {
              const editable = editableSet.has(slot.idx)
              const st = statusMap[slot.idx]
              const widthCh = Math.max(slot.core.length + 1.5, 4)
              return (
                <span className="ds-token" key={slot.idx}>
                  {slot.leading && <span className="ds-punct">{slot.leading}</span>}
                  {editable ? (
                    <input
                      ref={(el) => { if (el) inputRefs.current[slot.idx] = el; else delete inputRefs.current[slot.idx] }}
                      type="text"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      readOnly={Boolean(st)}
                      value={values[slot.idx] || ''}
                      style={{ width: `${widthCh}ch` }}
                      className={`ds-slot-input${st ? ' ' + st : ''}${wrongSlot === slot.idx ? ' wrong' : ''}`}
                      aria-label={`第 ${slot.idx + 1} 个词`}
                      onFocus={() => setActiveSlot(slot.idx)}
                      onChange={(e) => handleSlotChange(slot.idx, e.target.value)}
                      onKeyDown={(e) => handleSlotKeyDown(slot.idx, e)}
                    />
                  ) : (
                    <span className="ds-static-word">{slot.core}</span>
                  )}
                  {slot.trailing && <span className="ds-punct">{slot.trailing}</span>}
                </span>
              )
            })}
          </div>
        )}

        {passed && (
          <div className="ds-pass-result">
            <span className="ds-pass-en">{cue.text}</span>
            {cue.cn && <span className="ds-pass-cn">{cue.cn}</span>}
          </div>
        )}

        <div className="ds-footer-bar">
          <div className="ds-assist-group">
            {!passed && (
              <>
                <button type="button" className="ds-assist-btn" onClick={hintCurrent} title={prefs.inputMode === 'chunks' ? '自动填入下一块' : '提示当前词首字母 (Alt+H)'}>
                  <Icon name="sparkles" size={13} /><span>{prefs.inputMode === 'chunks' ? '提示一块' : '首字母'}</span>
                </button>
                {prefs.inputMode !== 'chunks' && (
                  <button type="button" className="ds-assist-btn" onClick={revealCurrent} title="揭晓当前词答案 (Alt+A)">
                    <span>揭晓此词</span>
                  </button>
                )}
              </>
            )}
            {prefs.promptMode === 'listen' && cue.cn && (
              <button type="button" className={`ds-assist-btn${showCnPeek ? ' active' : ''}`} onClick={() => setShowCnPeek((v) => !v)}>
                <Icon name={showCnPeek ? 'eyeOff' : 'eye'} size={13} /><span>{showCnPeek ? '隐藏中文' : '看中文'}</span>
              </button>
            )}
            <button type="button" className={`ds-assist-btn${prefs.autoNextOnPass ? ' active' : ''}`} onClick={() => updatePref({ autoNextOnPass: !prefs.autoNextOnPass })} title="通关后自动跳下一句">
              <span>自动下一句</span>
            </button>
          </div>
          <div className="ds-nav-group">
            <button type="button" className="ds-assist-btn" disabled={cueIndex <= 0} onClick={() => { clearTimers(); onMoveCue?.(-1) }}>上一句</button>
            <button type="button" className="ds-next-btn" disabled={cueIndex >= totalCues - 1} onClick={() => { clearTimers(); onMoveCue?.(1) }}>
              <span>{passed ? '下一句' : '跳过'}</span><Icon name="chevronRight" size={15} />
            </button>
          </div>
        </div>
      </div>

      {prefs.inputMode !== 'chunks' && (
        <div className="ds-kbd-row">
          <span><kbd>Space</kbd> / <kbd>Enter</kbd> 校验并跳下一词</span>
          <span><kbd>Tab</kbd> 重播本句</span>
          <span><kbd>Alt+W</kbd> 听这词</span>
          <span><kbd>Alt+H</kbd> 提示字母</span>
          <span><kbd>Alt+A</kbd> 揭晓此词</span>
        </div>
      )}

      {showMistakes && mistakeList.length > 0 && (
        <div className="ds-mistakes-panel">
          <div className="ds-mistakes-head">
            <strong>本集薄弱词（点击查词，点 + 加入复习本）</strong>
            <button type="button" className="ds-assist-btn" onClick={() => setShowMistakes(false)}>收起</button>
          </div>
          <div className="ds-mistakes-chips">
            {mistakeList.map((m) => (
              <div className="ds-mistake-chip" key={m.word.toLowerCase()}>
                <span onClick={() => onLookupWord?.(m.word, cueIndex)}>{m.word}</span>
                <small>×{m.count}</small>
                <span className="ds-add-tag" role="button" tabIndex={0} title={`将 ${m.word} 加入复习本`} onClick={() => onAddWordToNotebook?.(m.word)} onKeyDown={(e) => { if (e.key === 'Enter') onAddWordToNotebook?.(m.word) }}>+ 复习</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})

export default DictationStudio
