import { useEffect, useState } from 'react'
import api from '../services/api'
import { unwrap } from '../lib/media-utils.js'
import { isDeviceOffline } from '../lib/native.js'
import { Icon } from './Icons.jsx'
import './DictCardModal.css'

function highlightTerm(sentence, term) {
  if (!sentence || !term) return sentence
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return String(sentence).split(new RegExp('(' + esc + ')', 'gi')).map((p, i) =>
    p.toLowerCase() === term.toLowerCase() ? <mark key={i} className="dc-example-mark">{p}</mark> : <span key={i}>{p}</span>
  )
}

export function DictSelectionBar({ term, wordCount, loading, onCancel, onAnalyze }) {
  if (!term) return null
  return (
    <div className="dc-selection-bar" role="region" aria-label="选词分析">
      <div className="dc-selection-text"><span className="dc-selection-label">已选择：</span><strong className="dc-selection-term">{term}</strong></div>
      <div className="dc-selection-actions">
        <button type="button" className="dc-btn-cancel" onClick={onCancel} disabled={loading}>取消 <kbd>Esc</kbd></button>
        <button type="button" className="dc-btn-analyze" onClick={onAnalyze} disabled={loading}>{loading ? '分析中…' : <>分析 {wordCount} 个单词 <kbd>Enter</kbd></>}</button>
      </div>
    </div>
  )
}

export default function DictCardModal({ open, term, data, loading, error, preferOther = '', onClose, onPlayAudio, onAddNotebook, onOpenClips }) {
  const word = data?.word || term
  const [clipCount, setClipCount] = useState(null)

  useEffect(() => {
    if (!open || !onOpenClips || !word?.trim() || isDeviceOffline()) { setClipCount(null); return }
    let active = true
    api.searchClips(word.trim(), { preferOther, limit: 40 }).then((raw) => {
      if (!active) return
      const d = unwrap(raw, {})
      setClipCount(Number(d.total_all || 0))
    }).catch(() => { if (active) setClipCount(null) })
    return () => { active = false }
  }, [open, word, preferOther, onOpenClips])

  if (!open) return null
  const phoneticUs = data?.phonetic_us || data?.ipa_us || ''
  const phoneticUk = data?.phonetic_uk || data?.ipa_uk || ''
  const translation = data?.translation || data?.definition || data?.meaning || ''
  const collocations = Array.isArray(data?.collocations) ? data.collocations : []
  const enDefinitions = Array.isArray(data?.en_definitions) ? data.en_definitions : []
  const synonyms = Array.isArray(data?.synonyms) ? data.synonyms : []
  const antonyms = Array.isArray(data?.antonyms) ? data.antonyms : []

  return (
    <div className="dc-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label={'词典查询 ' + word}>
      <div className="dc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dc-header">
          <div className="dc-header-top">
            <span className="dc-badge"><Icon name="bookOpen" size={15} /><span>词典释义</span></span>
            <div className="dc-header-actions">
              {onAddNotebook && <button type="button" className="dc-add-btn" onClick={() => onAddNotebook(word)}>加入复习本</button>}
              <button type="button" className="dc-close-btn" data-native-back-close aria-label="关闭" onClick={onClose}>×</button>
            </div>
          </div>
          <div className="dc-word-row"><h3>{word}</h3>{data?.pos && <span className="dc-pos">{data.pos}</span>}</div>
          <div className="dc-phonetics">
            <button type="button" className="dc-phonetic-pill" onClick={() => onPlayAudio?.(word, 'us')}><span>US</span><strong>{phoneticUs || '美音'}</strong><Icon name="volume2" size={14} /></button>
            <button type="button" className="dc-phonetic-pill" onClick={() => onPlayAudio?.(word, 'uk')}><span>UK</span><strong>{phoneticUk || '英音'}</strong><Icon name="volume2" size={14} /></button>
          </div>
          {onOpenClips && (clipCount === null || clipCount > 0) && (
            <button type="button" className="dc-clips-banner" onClick={() => onOpenClips(word)}>
              <span className="dc-clips-banner-left"><Icon name="film" size={15} /><span>{clipCount > 0 ? `原声视频语境 · ${clipCount} 处切片连播` : '查看全库原声视频语境'}</span></span>
              <Icon name="chevronRight" size={16} />
            </button>
          )}
        </div>
        <div className="dc-body">
          {loading && <div className="dc-state">正在查询词典…</div>}
          {!loading && error && <div className="dc-state dc-error"><p>{error}</p><div className="dc-ext-links">
            <a href={'https://dict.youdao.com/result?word=' + encodeURIComponent(word) + '&lang=en'} target="_blank" rel="noopener noreferrer">有道词典 ↗</a>
            <a href={'https://www.google.com/search?q=' + encodeURIComponent(word) + '+meaning'} target="_blank" rel="noopener noreferrer">Google 释义 ↗</a>
          </div></div>}
          {!loading && !error && data && <>
            {translation && <section className="dc-block dc-block-cyan"><h4>中文释义</h4><p className="dc-translation">{translation}</p></section>}
            {enDefinitions.length > 0 && <section className="dc-block dc-block-green"><h4>英英释义</h4><ul className="dc-en-list">{enDefinitions.slice(0, 6).map((item, idx) => <li key={idx}>{item.part_of_speech && <span className="dc-en-pos">{item.part_of_speech}</span>}<span>{item.definition}</span></li>)}</ul></section>}
            {(data.context_meaning_en || data.context_meaning_zh) && <section className="dc-block dc-block-green"><h4>语境含义</h4>{data.context_meaning_en && <p className="dc-ctx-en">{data.context_meaning_en}</p>}{data.context_meaning_zh && <p className="dc-ctx-zh">{data.context_meaning_zh}</p>}</section>}
            {data.usage_tip && <section className="dc-block dc-block-amber"><h4>用法提示</h4><p>{data.usage_tip}</p></section>}
            {(data.example_en || data.example_zh) && <section className="dc-block dc-block-cyan"><h4>例句</h4>{data.example_en && <p className="dc-ex-en">“{highlightTerm(data.example_en, word)}”</p>}{data.example_zh && <p className="dc-ex-zh">→ {data.example_zh}</p>}</section>}
            {collocations.length > 0 && <section className="dc-block dc-block-soft"><h4>常用搭配</h4><ul className="dc-list">{collocations.map((c, i) => <li key={i}><strong>{c.text || c}</strong>{c.meaning && <span>{c.meaning}</span>}</li>)}</ul></section>}
            {(synonyms.length > 0 || antonyms.length > 0) && <section className="dc-block dc-block-soft"><h4>{synonyms.length > 0 ? '同义词' : '反义词'}</h4><ul className="dc-list">{synonyms.map((s, i) => <li key={'s-' + i}><strong>{s.text || s}</strong>{s.meaning && <span>{s.meaning}</span>}</li>)}{antonyms.map((a, i) => <li key={'a-' + i}><strong>反义：{a.text || a}</strong>{a.meaning && <span>{a.meaning}</span>}</li>)}</ul></section>}
            {data.common_mistake && <section className="dc-block dc-block-rose"><h4>常见错误</h4><p>{data.common_mistake}</p></section>}
          </>}
        </div>
      </div>
    </div>
  )
}
