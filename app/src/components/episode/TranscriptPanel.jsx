import { Fragment, memo } from 'react'
import { formatPlaybackTime } from '../../lib/episode-player.js'
import { useClockValue } from '../../lib/playback-clock.js'
import { Icon } from '../Icons.jsx'
import { PlayerIcon } from './EpisodeIcons.jsx'
import { CueProgressBar } from './PlayerControls.jsx'

function renderWordSpans(tokens, cueIndex, activeWordIdx, onLookup) {
  const handleClick = (e) => {
    const el = e.target?.closest?.('.cue-word')
    if (el?.dataset?.term) onLookup(el.dataset.term, cueIndex, e)
  }
  return (
    <span onClick={handleClick}>
      {tokens.map((tok, i) => {
        const active = i === activeWordIdx
        return (
          <Fragment key={i}>
            <span
              data-term={tok.term}
              aria-current={active ? 'true' : undefined}
              className={`cue-word${active ? ' cue-word-active' : ''}${tok.hue ? ` keyword-highlight keyword-highlight-${tok.hue}` : ''}`}
            >{tok.text}</span>{i < tokens.length - 1 ? ' ' : ''}
          </Fragment>
        )
      })}
    </span>
  )
}

export const StaticCueWords = memo(function StaticCueWords({ tokens, cueIndex, onLookup }) {
  if (!tokens) return null
  return renderWordSpans(tokens, cueIndex, -1, onLookup)
})

export const ActiveCueWords = memo(function ActiveCueWords({ tokens, cueIndex, clock, onLookup }) {
  const activeWordIdx = useClockValue(clock, (t) => {
    if (!tokens) return -1
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (Number.isFinite(tok.start) && Number.isFinite(tok.end) && tok.end >= tok.start && t >= tok.start && t < tok.end) return i
    }
    return -1
  })
  if (!tokens) return null
  return renderWordSpans(tokens, cueIndex, activeWordIdx, onLookup)
})

export const ClozeCue = memo(function ClozeCue({ cue }) {
  if (!cue) return null
  let wi = 0
  return cue.text.split(/(\s+)/).map((tok, i) => (
    /^\s+$/.test(tok) ? tok : wi++ % 2 === 1 ? <input key={`${tok}-${i}`} className="cloze-input" aria-label="填空" defaultValue="" /> : <span key={`${tok}-${i}`}>{tok}</span>
  ))
})

export const RecordingControls = memo(function RecordingControls({ idx, hasRecording, isPlayingRec, onPlay, onReRecord, onDelete }) {
  if (!hasRecording) return null
  return (
    <div className="recording-controls" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="recording-play-button" title={isPlayingRec ? '暂停' : '播放我的录音'} aria-label={isPlayingRec ? '暂停' : '播放我的录音'} onClick={() => onPlay(idx)}>
        <PlayerIcon name={isPlayingRec ? 'pause' : 'play'} size={16} />
        <span>{isPlayingRec ? '暂停' : '我的录音'}</span>
      </button>
      <span className="recording-controls-spacer" />
      <button type="button" className="recording-icon-button" title="重新录音" aria-label="重新录音" onClick={() => onReRecord(idx)}><PlayerIcon name="refresh" size={16} /></button>
      <button type="button" className="recording-icon-button recording-delete-button" title="删除录音" aria-label="删除录音" onClick={() => onDelete(idx)}><Icon name="trash2" size={16} /></button>
    </div>
  )
})

function MobileRowActions({ idx, cue, hasNote, isFav, isDictated, isRecActive, isRecording, onOpenNote, onToggleFav, onOpenNotebook, onDictate, onRecord }) {
  return (
    <div className="transcript-mobile-actions">
      <span className="transcript-mobile-index">#{idx + 1}</span>
      <button type="button" className={hasNote ? 'active' : ''} title={hasNote ? '编辑笔记' : '添加笔记'} onClick={(e) => { e.stopPropagation(); onOpenNote(idx) }}><Icon name="squarePen" size={16} strokeWidth={1.8} /></button>
      <button type="button" className={isFav ? 'active' : ''} title="收藏句子" onClick={(e) => { e.stopPropagation(); onToggleFav(cue, idx) }}><Icon name="star" size={16} strokeWidth={1.8} fill={isFav ? 'currentColor' : 'none'} /></button>
      <button type="button" title="加入复习本" onClick={(e) => { e.stopPropagation(); onOpenNotebook(cue, idx) }}><Icon name="bookOpen" size={16} strokeWidth={1.8} /></button>
      <button type="button" className={isDictated ? 'active' : ''} title={isDictated ? '已听写过 · 点击重做' : '听写这一句'} onClick={(e) => { e.stopPropagation(); onDictate(idx) }}><Icon name="headphones" size={16} strokeWidth={1.8} /></button>
      <div className="transcript-mobile-actions-spacer" />
      <button type="button" className={isRecActive ? 'active' : ''} title={isRecording ? '停止录音' : isRecActive ? '重新录音' : '开始录音'} onClick={(e) => { e.stopPropagation(); onRecord(idx) }}><Icon name="mic" size={16} strokeWidth={1.8} /></button>
    </div>
  )
}

const TranscriptRow = memo(function TranscriptRow({
  cue, idx, tokens, studyMode, isActive, clock, hasNote, isFav, isDictated,
  isRecording, hasRecording, isPlayingRec, activeItemRef,
  onSelectCue, onLookup, onOpenNote, onToggleFav, onOpenNotebook, onDictate, onRecord, onPlayRec, onDeleteRec,
}) {
  return (
    <div
      ref={isActive ? activeItemRef : undefined} role="button" tabIndex={0}
      className={`transcript-item ${isActive ? 'active' : ''}`}
      onClick={() => onSelectCue(idx)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectCue(idx) } }}
    >
      <div className="transcript-item-top">
        <span className="transcript-index">#{idx + 1}</span>
        <span className="transcript-time">{formatPlaybackTime(cue.start)}</span>
        <div className="transcript-actions">
          <button type="button" className={isDictated ? 'active' : ''} title={isDictated ? '已听写过 · 点击重做' : '听写这一句'} onClick={(e) => { e.stopPropagation(); onDictate(idx) }}><Icon name="headphones" size={15} strokeWidth={1.8} /></button>
          <button type="button" className={isRecording || hasRecording ? 'active' : ''} title={isRecording ? '停止录音' : hasRecording ? '重新录音' : '跟读录音'} onClick={(e) => { e.stopPropagation(); onRecord(idx) }}><Icon name="mic" size={15} strokeWidth={1.8} /></button>
          <button type="button" className={hasNote ? 'active' : ''} title={hasNote ? '编辑笔记' : '添加笔记'} onClick={(e) => { e.stopPropagation(); onOpenNote(idx) }}><Icon name="squarePen" size={15} strokeWidth={1.8} /></button>
          <button type="button" className={isFav ? 'active' : ''} title="收藏句子" onClick={(e) => { e.stopPropagation(); onToggleFav(cue, idx) }}><Icon name="star" size={15} strokeWidth={1.8} fill={isFav ? 'currentColor' : 'none'} /></button>
          <button type="button" title="加入复习本" onClick={(e) => { e.stopPropagation(); onOpenNotebook(cue, idx) }}><Icon name="bookOpen" size={15} strokeWidth={1.8} /></button>
        </div>
      </div>
      <div className="transcript-content">
        {studyMode !== 'cn' && (
          <div className="subtitle-en-text">
            {studyMode === 'cloze' ? <ClozeCue cue={cue} />
              : isActive ? <ActiveCueWords tokens={tokens} cueIndex={idx} clock={clock} onLookup={onLookup} />
              : <StaticCueWords tokens={tokens} cueIndex={idx} onLookup={onLookup} />}
          </div>
        )}
        {studyMode !== 'en' && <div className="subtitle-cn-text">{cue.cn}</div>}
      </div>
      {studyMode !== 'cloze' && <RecordingControls idx={idx} hasRecording={hasRecording} isPlayingRec={isPlayingRec} onPlay={onPlayRec} onReRecord={onRecord} onDelete={onDeleteRec} />}
      <MobileRowActions idx={idx} cue={cue} hasNote={hasNote} isFav={isFav} isDictated={isDictated} isRecActive={isRecording || hasRecording} isRecording={isRecording} onOpenNote={onOpenNote} onToggleFav={onToggleFav} onOpenNotebook={onOpenNotebook} onDictate={onDictate} onRecord={onRecord} />
      {isActive && <CueProgressBar clock={clock} cue={cue} idx={idx} />}
    </div>
  )
})

const IntensiveRow = memo(function IntensiveRow({
  cue, idx, tokens, isActive, clock, hasNote, isFav, isDictated,
  isRecording, hasRecording, activeItemRef,
  onSelectCue, onLookup, onOpenNote, onToggleFav, onOpenNotebook, onDictate, onRecord,
}) {
  return (
    <article ref={isActive ? activeItemRef : undefined} className={`intensive-item ${isActive ? 'active' : ''}`} onClick={() => onSelectCue(idx)}>
      <div className="subtitle-en-text">
        {isActive ? <ActiveCueWords tokens={tokens} cueIndex={idx} clock={clock} onLookup={onLookup} /> : <StaticCueWords tokens={tokens} cueIndex={idx} onLookup={onLookup} />}
      </div>
      <div className="subtitle-cn-text">{cue.cn}</div>
      {isActive && <CueProgressBar clock={clock} cue={cue} idx={idx} />}
      {cue.analysis && <div className="intensive-analysis">
        {cue.analysis.takeaway && <p><strong>学习要点</strong> {cue.analysis.takeaway}</p>}
        {cue.analysis.phonetics && <p><strong>发音提示</strong> {cue.analysis.phonetics}</p>}
        {Array.isArray(cue.analysis.expressions) && cue.analysis.expressions.length > 0 && <div><strong>地道表达</strong>{cue.analysis.expressions.map((ex) => <p key={ex.phrase}><b>{ex.phrase}</b>：{ex.explanation}</p>)}</div>}
      </div>}
      <MobileRowActions idx={idx} cue={cue} hasNote={hasNote} isFav={isFav} isDictated={isDictated} isRecActive={isRecording || hasRecording} isRecording={isRecording} onOpenNote={onOpenNote} onToggleFav={onToggleFav} onOpenNotebook={onOpenNotebook} onDictate={onDictate} onRecord={onRecord} />
    </article>
  )
})

function VocabPanel({ items, selectedVocabIndex, vocabDetail, vocabFavoriteIds, onSelectVocab, onOpenNotebook, onToggleVocabFav, onPlayWord }) {
  if (selectedVocabIndex === null) {
    return (
      <section className="episode-transcript vocab-transcript">
        <div className="vocab-header">重点单词 &amp; 地道表达 {items.length} 条</div>
        <div className="transcript-scroll vocab-list">
          {items.map((item, idx) => (
            <button type="button" className="vocab-card" key={item.id || item.word || idx} onClick={() => onSelectVocab(idx, item)}>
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
        <button type="button" aria-label="返回词卡列表" onClick={() => onSelectVocab(null, null)}><PlayerIcon name="chevLeft" size={20} /></button>
        <div className="vocab-detail-counter">
          <button type="button" aria-label="上一词" disabled={idx <= 0} onClick={() => onSelectVocab(idx - 1, items[idx - 1])}><PlayerIcon name="chevLeft" size={18} /></button>
          <span>{idx + 1}/{items.length}</span>
          <button type="button" aria-label="下一词" disabled={idx >= items.length - 1} onClick={() => onSelectVocab(idx + 1, items[idx + 1])}><PlayerIcon name="chevRight" size={18} /></button>
        </div>
        <div className="vocab-detail-actions">
          <button type="button" aria-label="加入本子" onClick={() => onOpenNotebook('vocab', item.id || item.word)}><Icon name="bookOpen" size={20} /></button>
          <button type="button" className={vocabFavoriteIds[String(item.id ?? item.word ?? idx)] ? 'active' : ''} aria-label="收藏词汇" onClick={() => onToggleVocabFav(item, idx)}><Icon name="star" size={20} /></button>
        </div>
      </div>
      <div className="vocab-detail-scroll">
        <div className="vocab-detail-heading"><h2>{item.word}</h2><span>{item.type || item.pos || '单词'}</span></div>
        <div className="vocab-detail-phonetics">
          {phUs && <div><span>US</span><strong>/{phUs.replace(/^\/|\/$/g, '')}/</strong><button type="button" aria-label="播放美式发音" onClick={() => onPlayWord(item.word, 'us')}><Icon name="volume2" size={16} /></button></div>}
          {phUk && <div><span>UK</span><strong>/{phUk.replace(/^\/|\/$/g, '')}/</strong><button type="button" aria-label="播放英式发音" onClick={() => onPlayWord(item.word, 'uk')}><Icon name="volume2" size={16} /></button></div>}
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

export const TranscriptPanel = memo(function TranscriptPanel({
  studyMode, video, transcript, parsedCues, currentCueIndex, clock,
  selectedVocabIndex, vocabDetail, sentenceFavoriteIds, vocabFavoriteIds,
  notes, dictatedIndices, recordingIndex, recordedIndices, playingRecordingIndex,
  activeItemRef, onSelectCue, onLookup, onOpenNote, onToggleFav, onOpenSentenceNotebook,
  onOpenVocabNotebook, onDictate, onRecord, onPlayRec, onDeleteRec,
  onSelectVocab, onToggleVocabFav, onPlayWord,
}) {
  if (studyMode === 'vocab') {
    return (
      <VocabPanel
        items={video.vocab || []} selectedVocabIndex={selectedVocabIndex} vocabDetail={vocabDetail}
        vocabFavoriteIds={vocabFavoriteIds} onSelectVocab={onSelectVocab}
        onOpenNotebook={onOpenVocabNotebook} onToggleVocabFav={onToggleVocabFav} onPlayWord={onPlayWord}
      />
    )
  }
  if (studyMode === 'intensive') {
    return (
      <section className="episode-transcript intensive-transcript">
        <div className="intensive-header">精读模式 · 第 {currentCueIndex + 1} 句 / 共 {transcript.length} 句</div>
        <div className="transcript-scroll">
          {transcript.map((cue, idx) => (
            <IntensiveRow
              key={cue.id || cue.start} cue={cue} idx={idx} tokens={parsedCues[idx]?.tokens}
              isActive={idx === currentCueIndex} clock={clock} hasNote={Boolean(notes[idx])}
              isFav={Boolean(sentenceFavoriteIds[String(cue.id ?? idx)])} isDictated={dictatedIndices.has(idx)}
              isRecording={recordingIndex === idx} hasRecording={recordedIndices.has(idx)}
              activeItemRef={activeItemRef} onSelectCue={onSelectCue} onLookup={onLookup}
              onOpenNote={onOpenNote} onToggleFav={onToggleFav} onOpenNotebook={onOpenSentenceNotebook}
              onDictate={onDictate} onRecord={onRecord}
            />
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
        {transcript.map((cue, idx) => (
          <TranscriptRow
            key={cue.id || cue.start} cue={cue} idx={idx} tokens={parsedCues[idx]?.tokens}
            studyMode={studyMode} isActive={idx === currentCueIndex} clock={clock}
            hasNote={Boolean(notes[idx])} isFav={Boolean(sentenceFavoriteIds[String(cue.id ?? idx)])}
            isDictated={dictatedIndices.has(idx)} isRecording={recordingIndex === idx}
            hasRecording={recordedIndices.has(idx)} isPlayingRec={playingRecordingIndex === idx}
            activeItemRef={activeItemRef} onSelectCue={onSelectCue} onLookup={onLookup}
            onOpenNote={onOpenNote} onToggleFav={onToggleFav} onOpenNotebook={onOpenSentenceNotebook}
            onDictate={onDictate} onRecord={onRecord} onPlayRec={onPlayRec} onDeleteRec={onDeleteRec}
          />
        ))}
      </div>
    </section>
  )
})
