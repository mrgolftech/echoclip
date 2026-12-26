import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { Icon } from '../components/Icons.jsx'
import ContextClipsModal from '../components/ContextClipsModal.jsx'
import { enrichVocabItemsWithDict, escapeRegex, findVocabEntry, loadVideoLookupMaps, playWordAudio, speakText, stripItemPrefix, unwrap } from '../lib/media-utils.js'
import './NotebookDetail.css'

const FALLBACK_MEANINGS = [
  '高兴的；愉快的', '困难的；艰难的', '重要的；重大的', '便宜的；划算的', '美丽的；漂亮的',
  '危险的；冒险的', '安静的；平静的', '忙碌的；繁忙的', '聪明的；机灵的', '勇敢的；无畏的',
  '诚实的；正直的', '新鲜的；新近的', '温暖的；暖和的', '寒冷的；冰冷的', '明亮的；光亮的',
  '柔软的；温和的', '严格的；严厉的', '礼貌的；客气的', '熟悉的；常见的', '复杂的；繁杂的',
]
const FALLBACK_WORDS = [
  'busy', 'quiet', 'bright', 'heavy', 'simple', 'strange', 'polite', 'brave', 'fresh', 'strict',
  'gentle', 'curious', 'patient', 'cheap', 'manage', 'gather', 'remind', 'recall', 'spread', 'remain',
]

function findCarrierSentence(video, word, examples) {
  const w = (word || '').trim()
  if (!w) return null
  let re
  try { re = new RegExp('\b' + escapeRegex(w) + '\b', 'i') } catch { return null }
  const tMatch = (video?.transcript || []).find((s) => re.test(s.text || s.en || ''))
  if (tMatch) return { en: tMatch.text || tMatch.en || '', cn: tMatch.cn || '', source: 'video' }
  const eMatch = (examples || []).find((ex) => re.test(ex.en || ''))
  return eMatch ? { en: eMatch.en || '', cn: eMatch.cn || '', source: 'example' } : null
}

function splitSentence(sentence, word) {
  if (!sentence || !word) return null
  try {
    const m = new RegExp('\b' + escapeRegex(word) + '\b', 'i').exec(sentence)
    if (m) return { before: sentence.slice(0, m.index), hit: m[0], after: sentence.slice(m.index + m[0].length) }
  } catch {}
  return null
}

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const buildOptions = (ans, distractors, fallback) =>
  shuffle([ans, ...shuffle([...new Set([...distractors, ...fallback])].filter((d) => d && d !== ans)).slice(0, 3)])

const getVocabMode = (item) => {
  if (!item.meaning) return 'learn'
  const lv = item.reviewState?.familiarity_level
  return lv == null ? 'learn' : lv <= 1 ? 'mcq' : lv <= 3 ? 'cloze' : 'spell'
}

const checkSpelling = (input, answer) => {
  if (!input) return 'empty'
  const a = answer.toLowerCase().trim(), b = input.toLowerCase().trim()
  return a === b ? 'correct' : a.replace(/[^a-z]/g, '') === b.replace(/[^a-z]/g, '') ? 'close' : 'wrong'
}

export default function NotebookDetail() {
  const { notebookId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const type = searchParams.get('type') === 'vocab' ? 'vocab' : 'sentence'
  const resumeKey = `echoclip_nb_review_${notebookId}_${type}`

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState([])
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [finished, setFinished] = useState(false)
  const [playingClip, setPlayingClip] = useState(false)
  const [previewClip, setPreviewClip] = useState(null)
  const knownCount = useRef(0)
  const unknownCount = useRef(0)
  const advancingRef = useRef(false)
  const clipAudioRef = useRef(null)
  const clipTimerRef = useRef(null)

  const stopClip = useCallback(() => {
    if (clipTimerRef.current) { clearTimeout(clipTimerRef.current); clipTimerRef.current = null }
    if (clipAudioRef.current) { clipAudioRef.current.pause(); clipAudioRef.current.ontimeupdate = null }
    setPlayingClip(false)
  }, [])

  useEffect(() => () => stopClip(), [stopClip])

  const loadSession = useCallback(async () => {
    setLoading(true); setFinished(false); setIndex(0); setRevealed(false)
    knownCount.current = 0; unknownCount.current = 0; advancingRef.current = false
    try {
      const [itemsRes, rsRes] = await Promise.all([
        api.getNotebookItems(notebookId),
        type === 'vocab' ? api.getAllReviewStates().catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
      ])
      const rawItems = unwrap(itemsRes)
      const filtered = (Array.isArray(rawItems) ? rawItems : []).filter((i) =>
        type === 'vocab' ? (i.item_type === 'vocab' || i.item_type === 'word') : i.item_type === 'sentence'
      )
      const rsMap = {}
      for (const rs of (Array.isArray(unwrap(rsRes)) ? unwrap(rsRes) : [])) {
        if (rs.item_type === 'vocab' || rs.item_type === 'word') rsMap[rs.item_id] = rs
      }

      const { vMap, tMap: tMaps, vcbMap: vcbMaps } = await loadVideoLookupMaps(filtered.map((i) => i.video_id))

      const enriched = filtered.map((i) => {
        const v = vMap[i.video_id], itemId = stripItemPrefix(i.item_id)
        if (i.item_type === 'sentence') {
          const sub = tMaps[i.video_id]?.[itemId] || {}
          return {
            id: i.id, itemType: 'sentence', sentenceId: i.item_id,
            en: sub.text || '', cn: sub.cn || '',
            start: typeof sub.start === 'number' ? sub.start : null,
            end: typeof sub.end === 'number' ? sub.end : null,
            subtitleIndex: sub._index ?? 0,
            audioUrl: v?.audio_url || '', analysis: sub.analysis || null,
            episode: v?.episode || 0, title: v?.title || '', videoId: i.video_id,
          }
        }
        const vb = findVocabEntry(vcbMaps, i.video_id, i.item_id) || {}
        const word = vb.word || itemId.replace(/^v:/, '') || ''
        return {
          id: i.id, itemType: 'vocab', vocabId: i.item_id, word,
          phonetic: vb.ipa_us || vb.ipa_uk || '', type: vb.type || '',
          meaning: vb.meaning || i.definition || '', examples: vb.examples || [],
          carrier: findCarrierSentence(v, word, vb.examples || []),
          episode: v?.episode || 0, title: v?.title || '', videoId: i.video_id,
          reviewState: rsMap[i.item_id] || null,
        }
      }).filter((i) => (type === 'sentence' ? i.en : i.word))
      const finalItems = type === 'vocab' ? await enrichVocabItemsWithDict(enriched) : enriched
      setItems(finalItems)
      try {
        const saved = JSON.parse(sessionStorage.getItem(resumeKey) || 'null')
        if (saved && Date.now() - Number(saved.savedAt || 0) < 30 * 60 * 1000 && Number.isInteger(saved.index) && saved.index >= 0 && saved.index < finalItems.length) {
          setIndex(saved.index)
          setRevealed(Boolean(saved.revealed))
          knownCount.current = Number(saved.known || 0)
          unknownCount.current = Number(saved.unknown || 0)
        }
      } catch {}
    } catch (e) { console.error('load review error:', e) } finally { setLoading(false) }
  }, [notebookId, resumeKey, type])

  useEffect(() => {
    if (loading || finished || !items.length) return
    try {
      sessionStorage.setItem(resumeKey, JSON.stringify({
        index, revealed, known: knownCount.current, unknown: unknownCount.current, savedAt: Date.now(),
      }))
    } catch {}
  }, [loading, finished, items.length, index, revealed, resumeKey])

  const clearResume = useCallback(() => {
    try { sessionStorage.removeItem(resumeKey) } catch {}
  }, [resumeKey])

  useEffect(() => { loadSession() }, [loadSession])

  const current = items[index], total = items.length, isLast = index >= total - 1
  const progress = total > 0 ? ((index + 1) / total) * 100 : 0

  const playSentenceClip = useCallback((item, e) => {
    e?.stopPropagation?.()
    if (!item) return
    if (playingClip) { stopClip(); return }
    if (!item.audioUrl || item.start == null) { speakText(item.en, 1); return }
    try {
      stopClip()
      const audio = new Audio(item.audioUrl)
      clipAudioRef.current = audio; setPlayingClip(true)
      const start = Math.max(0, item.start)
      const end = item.end != null && item.end > start ? item.end + 0.15 : null
      audio.onloadedmetadata = () => {
        try { audio.currentTime = start } catch {}
        audio.play().catch(() => { stopClip(); speakText(item.en, 1) })
      }
      audio.ontimeupdate = () => { if (end != null && audio.currentTime >= end) stopClip() }
      audio.onended = stopClip
      audio.onerror = () => { stopClip(); speakText(item.en, 1) }
      if (end != null) clipTimerRef.current = setTimeout(stopClip, Math.ceil((end - start + 1.5) * 1000))
    } catch { stopClip(); speakText(item.en, 1) }
  }, [playingClip, stopClip])

  const handleResult = useCallback(async (known) => {
    if (!current || advancingRef.current) return
    advancingRef.current = true
    if (known) knownCount.current += 1; else unknownCount.current += 1
    const isVocab = current.itemType === 'vocab'
    try {
      await api.updateReviewState({
        item_type: current.itemType,
        item_id: isVocab ? current.vocabId : current.sentenceId,
        video_id: current.videoId, notebook_id: notebookId, last_result_known: known,
      })
    } catch {}
    setTimeout(() => {
      stopClip()
      advancingRef.current = false
      if (isLast) { clearResume(); setFinished(true) }
      else { setRevealed(false); setIndex((i) => Math.min(i + 1, total - 1)) }
    }, isVocab ? (known ? 550 : 380) : 260)
  }, [clearResume, current, notebookId, isLast, stopClip, total])

  const exitReview = () => { clearResume(); navigate('/notebooks') }
  const restartReview = () => { clearResume(); loadSession() }

  if (loading) return <section className="rvs-page"><div className="rvs-loading">准备复习卡片中…</div></section>
  if (finished) {
    return (
      <section className="rvs-page"><div className="rvs-done-card">
        <div className="rvs-done-badge"><Icon name="check" size={28} strokeWidth={2.4} /></div>
        <h2>本轮复习完成</h2>
        <p className="rvs-done-sub">共完成 <b>{knownCount.current + unknownCount.current}</b> 条{type === 'sentence' ? '句子' : '词汇'}复习，记录已同步至学习统计</p>
        <div className="rvs-done-metrics"><div><strong className="is-green">{knownCount.current}</strong><span>已记住</span></div><div><strong className="is-amber">{unknownCount.current}</strong><span>需加强</span></div></div>
        <div className="rvs-done-actions"><button type="button" className="rvs-btn-secondary" onClick={restartReview}>再练一轮</button><button type="button" className="rvs-btn-primary" onClick={exitReview}>返回复习</button></div>
      </div></section>
    )
  }

  const distractors = type === 'vocab' ? items.filter((it) => it.vocabId !== current?.vocabId) : []
  const openPreview = (item) => {
    if (!item?.episode || !Number.isInteger(item.subtitleIndex)) return
    stopClip()
    setPreviewClip({ episode: item.episode, subIndex: item.subtitleIndex })
  }
  return (
    <section className={'rvs-page' + (type === 'sentence' && current ? ' has-dock' : '')}>
      <header className="rvs-head">
        <button type="button" className="rvs-back" onClick={exitReview}><Icon name="arrowLeft" size={17} /><span>返回复习</span></button>
        <h1>{type === 'sentence' ? '句子复习' : '词汇复习'}</h1>
        <span className="rvs-counter"><b>{total ? index + 1 : 0}</b> / {total}</span>
      </header>
      <div className="rvs-progress" aria-hidden="true"><div className="rvs-progress-fill" style={{ width: progress + '%' }} /></div>

      {current ? (type === 'sentence' ? (
        <SentenceCard item={current} revealed={revealed} setRevealed={setRevealed} onPreview={() => openPreview(current)} playingClip={playingClip} onPlayClip={(e) => playSentenceClip(current, e)} />
      ) : (
        <VocabReviewCard key={current.vocabId || index} item={current} distractors={distractors} onResult={handleResult} />
      )) : (
        <div className="rvs-empty-card"><p>当前复习本还没有{type === 'sentence' ? '句子' : '词汇'}可复习</p><button type="button" className="rvs-btn-primary" onClick={exitReview}>返回复习本</button></div>
      )}

      {current && type === 'sentence' && (
        <div className="rvs-dock">
          {!revealed ? <button type="button" className="rvs-dock-reveal" onClick={() => setRevealed(true)}>查看中文与精讲</button> : (
            <div className="rvs-dock-pair">
              <button type="button" className="rvs-dock-hard" onClick={() => handleResult(false)}>还不熟</button>
              <button type="button" className="rvs-dock-easy" onClick={() => handleResult(true)}>我懂了</button>
            </div>
          )}
        </div>
      )}
      <ContextClipsModal open={Boolean(previewClip)} singleClip={previewClip} onClose={() => setPreviewClip(null)} />
    </section>
  )
}

function SentenceCard({ item, revealed, setRevealed, onPreview, playingClip, onPlayClip }) {
  if (!item) return null
  const expressions = Array.isArray(item.analysis?.expressions) ? item.analysis.expressions.slice(0, 4) : []
  return (
    <article className={'rvs-card rvs-sentence-card' + (!revealed ? ' is-front' : '')} onClick={() => !revealed && setRevealed(true)}>
      <div className="rvs-sentence-hero">
        <div className="rvs-sentence-toolbar">
          <span className="rvs-mode-pill">{revealed ? '精讲解析' : '听句回忆'}</span>
          <button type="button" className={'rvs-play-pill' + (playingClip ? ' is-playing' : '')} onClick={onPlayClip}><Icon name="volume2" size={15} /><span>{playingClip ? '正在播放…' : '播放原声'}</span></button>
        </div>
        <p className="rvs-en-text">{item.en}</p>
        {!revealed ? <p className="rvs-front-hint">先听一遍原声并在心里复述大意，点击卡片或下方按钮查看解析</p> : <p className="rvs-cn-text">{item.cn}</p>}
      </div>
      {revealed && (
        <div className="rvs-analysis">
          {item.analysis?.takeaway && <div className="rvs-note-block"><h4>学习要点</h4><p>{item.analysis.takeaway}</p></div>}
          {expressions.length > 0 && <div className="rvs-note-block"><h4>地道表达</h4><div className="rvs-expr-list">{expressions.map((ex, i) => (
            <div className="rvs-expr-item" key={i}>
              <div className="rvs-expr-phrase">{ex.phrase}</div>
              {ex.explanation && <p className="rvs-expr-desc">{ex.explanation}</p>}
              {(ex.example_en || ex.example_cn) && <div className="rvs-expr-example">{ex.example_en && <p className="en">{ex.example_en}</p>}{ex.example_cn && <p className="cn">{ex.example_cn}</p>}</div>}
            </div>
          ))}</div></div>}
          {item.analysis?.phonetics && <div className="rvs-note-block"><h4>语音与连读</h4><p>{item.analysis.phonetics}</p></div>}
          {item.analysis?.context && <div className="rvs-note-block"><h4>语境背景</h4><p>{item.analysis.context}</p></div>}
          <div className="rvs-source-bar">
            <span className="rvs-source-meta">EP {item.episode} · {item.title}</span>
            {item.episode > 0 && (
              <button type="button" className="rvs-source-link" onClick={(e) => { e.stopPropagation(); onPreview?.() }}>
                <Icon name="play" size={12} /><span>预览原视频第 {(item.subtitleIndex ?? 0) + 1} 句</span>
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

function WordHead({ item, speak }) {
  return <>
    <div className="rvs-word-head">
      <h2>{item.word}</h2>
      <button type="button" className="rvs-audio-circle" onClick={() => speak(item.word)} aria-label="朗读单词"><Icon name="volume2" size={18} /></button>
    </div>
    {item.phonetic && <p className="rvs-phonetic">/{item.phonetic.replace(/^\/|\/$/g, '')}/{item.type ? ' · ' + item.type : ''}</p>}
  </>
}

function CarrierBox({ carrier, split, revealed }) {
  if (!split) return null
  return (
    <div className="rvs-carrier-box">
      <p className="en">{split.before}<span className="rvs-blank">{revealed ? split.hit : '____'}</span>{split.after}</p>
      {carrier?.cn && <p className="cn">{carrier.cn}</p>}
    </div>
  )
}

function VocabReviewCard({ item, distractors, onResult }) {
  const audioRef = useRef(null)
  const mode = getVocabMode(item)
  const meaningDistractors = useMemo(() => distractors.map((d) => d.meaning).filter(Boolean), [distractors])
  const wordDistractors = useMemo(() => distractors.map((d) => d.word).filter(Boolean), [distractors])
  const speak = useCallback((w) => playWordAudio(w, audioRef), [])
  useEffect(() => () => { if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = '' } }, [])

  if (mode === 'learn') return <LearnCard item={item} speak={speak} onResult={onResult} />
  if (mode === 'mcq') return <ChoiceCard mode="mcq" item={item} distractors={meaningDistractors} speak={speak} onResult={onResult} />
  if (mode === 'cloze') return <ChoiceCard mode="cloze" item={item} distractors={wordDistractors} speak={speak} onResult={onResult} />
  return <SpellCard item={item} onResult={onResult} />
}

function LearnCard({ item, speak, onResult }) {
  const [revealed, setRevealed] = useState(false)
  return (
    <article className="rvs-card rvs-vocab-card">
      <span className="rvs-mode-pill is-blue">新词初识</span>
      <WordHead item={item} speak={speak} />
      {!revealed ? (
        <div className="rvs-vocab-front"><p className="rvs-front-hint">先试着回忆这个词的中文含义与用法</p><button type="button" className="rvs-dock-reveal" onClick={() => setRevealed(true)}>查看释义</button></div>
      ) : (
        <div className="rvs-vocab-back">
          <p className="rvs-meaning">{item.meaning || '暂无释义'}</p>
          {item.examples?.[0] && <div className="rvs-expr-example is-vocab"><p className="en">{item.examples[0].en}</p><p className="cn">{item.examples[0].cn}</p></div>}
          <div className="rvs-dock-pair"><button type="button" className="rvs-dock-hard" onClick={() => onResult(false)}>还不熟</button><button type="button" className="rvs-dock-easy" onClick={() => onResult(true)}>记住了</button></div>
        </div>
      )}
    </article>
  )
}

function ChoiceCard({ mode, item, distractors, speak, onResult }) {
  const isCloze = mode === 'cloze'
  const [wrong, setWrong] = useState([])
  const [done, setDone] = useState(false)
  const answer = isCloze ? item.word : item.meaning
  const split = useMemo(() => (isCloze && item.carrier ? splitSentence(item.carrier.en, item.word) : null), [isCloze, item.carrier, item.word])
  const options = useMemo(() => buildOptions(answer, distractors, isCloze ? FALLBACK_WORDS : FALLBACK_MEANINGS), [answer, distractors, isCloze])
  const isMatch = (opt) => isCloze ? opt.toLowerCase() === answer.toLowerCase() : opt === answer

  const pick = (val) => {
    if (done) return
    if (isMatch(val)) { setDone(true); setTimeout(() => onResult(true), isCloze ? 560 : 520) }
    else setWrong((w) => [...w, val])
  }
  const giveUp = () => { setDone(true); setTimeout(() => onResult(false), 400) }

  return (
    <article className="rvs-card rvs-vocab-card">
      <span className={'rvs-mode-pill ' + (isCloze ? 'is-teal' : 'is-crimson')}>{isCloze ? '语境填空' : '选义辨认'}</span>
      {isCloze ? <>
        <p className="rvs-cloze-hint">{item.meaning || ''}</p>
        {split ? <CarrierBox carrier={item.carrier} split={split} revealed={done} /> : <p className="rvs-front-hint">选出对应这个中文释义的英文词</p>}
      </> : <WordHead item={item} speak={speak} />}
      <div className={'rvs-options' + (isCloze ? ' is-grid' : '')}>
        {options.map((opt, i) => {
          const isCorrect = done && isMatch(opt)
          return <button key={i} type="button" className={'rvs-option-btn' + (wrong.includes(opt) ? ' is-wrong' : '') + (isCorrect ? ' is-correct' : '')} onClick={() => pick(opt)} disabled={done && !isCorrect}>{opt}</button>
        })}
      </div>
      {!done && <button type="button" className="rvs-giveup" onClick={giveUp}>不记得了，直接看答案</button>}
    </article>
  )
}

function SpellCard({ item, onResult }) {
  const [input, setInput] = useState('')
  const [state, setState] = useState('answering')
  const [feedback, setFeedback] = useState('')
  const split = useMemo(() => (item.carrier ? splitSentence(item.carrier.en, item.word) : null), [item.carrier, item.word])

  const submit = () => {
    if (state !== 'answering') return
    const res = checkSpelling(input, item.word)
    if (res === 'correct' || res === 'close') {
      setState('correct')
      setFeedback(res === 'close' ? '差一点点，正确拼写是 ' + item.word : '')
      setTimeout(() => onResult(true), res === 'close' ? 950 : 520)
    } else setFeedback(input ? '拼写不太对，再试一次' : '请先输入英文单词')
  }
  const hint = () => {
    const prefix = item.word.slice(0, Math.min(2, item.word.length))
    if (input.length < 2) setInput(prefix)
    setFeedback('开头提示：' + prefix + '…')
  }
  const giveUp = () => { setState('revealed'); setTimeout(() => onResult(false), 750) }

  return (
    <article className="rvs-card rvs-vocab-card">
      <span className="rvs-mode-pill is-amber">拼写巩固</span>
      <p className="rvs-meaning is-spell">{item.meaning || '（无释义）'}</p>
      <CarrierBox carrier={item.carrier} split={split} revealed={state !== 'answering'} />
      {state === 'answering' ? (
        <div className="rvs-spell-form">
          <input className="rvs-spell-input" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="输入英文单词…" autoFocus />
          {feedback && <p className="rvs-feedback is-wrong">{feedback}</p>}
          <div className="rvs-dock-pair"><button type="button" className="rvs-btn-secondary" onClick={hint}>首字母提示</button><button type="button" className="rvs-btn-primary" onClick={submit}>确认拼写</button></div>
          <button type="button" className="rvs-giveup" onClick={giveUp}>不记得了，直接看答案</button>
        </div>
      ) : (
        <div className="rvs-spell-result"><strong>{item.word}</strong>{feedback && <p className="rvs-feedback is-close">{feedback}</p>}</div>
      )}
    </article>
  )
}
