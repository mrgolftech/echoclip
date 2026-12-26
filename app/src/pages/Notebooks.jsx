import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { Icon } from '../components/Icons.jsx'
import ContextClipsModal from '../components/ContextClipsModal.jsx'
import { enrichVocabItemsWithDict, findVocabEntry, loadVideoLookupMaps, playWordAudio, stripItemPrefix, unwrap } from '../lib/media-utils.js'
import { isDeviceOffline, supportsOfflineCache } from '../lib/native.js'
import './Notebooks.css'

export default function Notebooks() {
  const [searchParams, setSearchParams] = useSearchParams()
  const audioRef = useRef(null)
  const [notebooks, setNotebooks] = useState([])
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(false)
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailTab, setDetailTab] = useState('sentence')
  const [detailLoading, setDetailLoading] = useState(false)
  const [openMenuId, setOpenMenuId] = useState(null)
  const [modal, setModal] = useState(null)
  const [modalInput, setModalInput] = useState('')
  const [modalBusy, setModalBusy] = useState(false)
  const [previewState, setPreviewState] = useState({ open: false, term: '', singleClip: null })
  const closePreview = useCallback(() => setPreviewState({ open: false, term: '', singleClip: null }), [])

  const loadDetail = useCallback(async (nbId, preferredTab, name) => {
    setDetailLoading(true)
    try {
      const raw = unwrap(await api.getNotebookItems(nbId))
      const items = Array.isArray(raw) ? raw : []
      const { vMap, tMap: tMaps, vcbMap: vcbMaps } = await loadVideoLookupMaps(items.map((i) => i.video_id))
      const sentences = [], vocabs = []
      for (const i of items) {
        const v = vMap[i.video_id], itemId = stripItemPrefix(i.item_id)
        if (i.item_type === 'sentence') {
          const sub = tMaps[i.video_id]?.[itemId]
          if (sub?.text) sentences.push({ notebookItemId: i.id, sentenceId: i.item_id, videoId: i.video_id, en: sub.text, cn: sub.cn || '', subIndex: sub._index, episode: v?.episode || 0, title: v?.title || '' })
        } else if (i.item_type === 'vocab' || i.item_type === 'word') {
          const vb = findVocabEntry(vcbMaps, i.video_id, i.item_id)
          const word = vb?.word || itemId.replace(/^v:/, '')
          if (word) vocabs.push({ notebookItemId: i.id, vocabId: i.item_id, videoId: i.video_id, word, meaning: vb?.meaning || '', phonetic: vb?.ipa_us || vb?.ipa_uk || '', vocabIndex: vb?._index, episode: v?.episode || 0, title: v?.title || '' })
        }
      }
      const enrichedVocabs = await enrichVocabItemsWithDict(vocabs)
      setDetail({ notebook: { id: nbId, name: name || '' }, sentences, vocabs: enrichedVocabs, totalSentenceCount: sentences.length, totalVocabCount: enrichedVocabs.length })
      if (preferredTab === 'vocab' || preferredTab === 'sentence') setDetailTab(preferredTab)
      else if (sentences.length === 0 && vocabs.length > 0) setDetailTab('vocab')
    } catch (e) { console.error('load detail error:', e) } finally { setDetailLoading(false) }
  }, [])

  const savedNotebookId = searchParams.get('notebookId')
  const savedTab = searchParams.get('tab')

  useEffect(() => {
    const close = () => setOpenMenuId(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const raw = unwrap(await api.getNotebooks())
        const list = Array.isArray(raw) ? raw : []
        if (!active) return
        setOfflineError(false)
        const enriched = list.map((n) => ({
          ...n,
          vocabCount: n.vocabCount ?? n.vocab_count ?? 0,
          sentenceCount: n.sentenceCount ?? n.sentence_count ?? 0,
          dueVocabCount: n.dueVocabCount ?? n.due_vocab_count ?? 0,
          dueSentenceCount: n.dueSentenceCount ?? n.due_sentence_count ?? 0,
        }))
        setNotebooks(enriched)
        setSummary({
          totalNotebooks: enriched.length,
          totalDueVocabCount: enriched.reduce((s, n) => s + n.dueVocabCount, 0),
          totalDueSentenceCount: enriched.reduce((s, n) => s + n.dueSentenceCount, 0),
        })
        if (enriched.length > 0) {
          const init = (savedNotebookId && enriched.find((n) => String(n.id) === String(savedNotebookId))) || enriched[0]
          setSelected((prev) => {
            const hit = prev && enriched.find((n) => String(n.id) === String(prev.id))
            if (hit) return hit
            loadDetail(init.id, savedTab, init.name)
            return init
          })
        } else { setSelected(null); setDetail(null) }
      } catch (e) {
        if (active && (e?.offline || isDeviceOffline())) setOfflineError(true)
        else console.error('load notebooks error:', e)
      } finally { if (active) setLoading(false) }
    }
    load()
    window.addEventListener('focus', load)
    return () => { active = false; window.removeEventListener('focus', load) }
  }, [loadDetail, savedNotebookId, savedTab])

  const selectNotebook = (nb) => {
    setSelected(nb); setOpenMenuId(null)
    setSearchParams({ notebookId: nb.id, tab: detailTab }, { replace: true })
    loadDetail(nb.id, null, nb.name)
  }
  const selectDetailTab = (nextTab) => {
    setDetailTab(nextTab)
    if (selected) setSearchParams({ notebookId: selected.id, tab: nextTab }, { replace: true })
  }
  const closeModal = () => { if (!modalBusy) { setModal(null); setModalInput('') } }
  const openModal = (type, target = null, initInput = '') => { setOpenMenuId(null); setModal({ type, target }); setModalInput(initInput) }

  const submitModal = async () => {
    if (!modal || modalBusy) return
    setModalBusy(true)
    try {
      if (modal.type === 'create') {
        const name = modalInput.trim()
        if (!name) return
        const item = unwrap(await api.createNotebook(name), null)
        if (item) {
          const next = { ...item, vocabCount: 0, sentenceCount: 0, dueVocabCount: 0, dueSentenceCount: 0 }
          setNotebooks((p) => [next, ...p])
          setSummary((p) => p ? { ...p, totalNotebooks: p.totalNotebooks + 1 } : p)
          setSelected(next); loadDetail(next.id, 'sentence', next.name)
        }
      } else if (modal.type === 'rename') {
        const name = modalInput.trim(), t = modal.target
        if (!name || !t) return
        await api.updateNotebook(t.id, { name })
        setNotebooks((p) => p.map((n) => n.id === t.id ? { ...n, name } : n))
        setDetail((p) => p?.notebook?.id === t.id ? { ...p, notebook: { ...p.notebook, name } } : p)
      } else if (modal.type === 'delete') {
        const id = modal.target.id
        await api.deleteNotebook(id)
        setNotebooks((p) => {
          const rem = p.filter((n) => n.id !== id)
          if (selected?.id === id) { const fb = rem[0] || null; setSelected(fb); if (fb) loadDetail(fb.id, null, fb.name); else setDetail(null) }
          return rem
        })
        setSummary((p) => p ? { ...p, totalNotebooks: Math.max(0, p.totalNotebooks - 1) } : p)
      } else if (modal.type === 'deleteItem' && selected) {
        const { type, id } = modal.target
        await api.removeNotebookItem(selected.id, type, id)
        const isSent = type === 'sentence'
        setDetail((p) => isSent
          ? { ...p, sentences: p.sentences.filter((s) => s.notebookItemId !== id), totalSentenceCount: Math.max(0, p.totalSentenceCount - 1) }
          : { ...p, vocabs: p.vocabs.filter((v) => v.notebookItemId !== id), totalVocabCount: Math.max(0, p.totalVocabCount - 1) })
        setNotebooks((p) => p.map((n) => n.id === selected.id ? (isSent ? { ...n, sentenceCount: Math.max(0, n.sentenceCount - 1) } : { ...n, vocabCount: Math.max(0, n.vocabCount - 1) }) : n))
      }
      setModal(null); setModalInput('')
    } catch (e) { console.error(modal.type + ' error:', e) } finally { setModalBusy(false) }
  }

  const totalDue = (summary?.totalDueVocabCount || 0) + (summary?.totalDueSentenceCount || 0)
  const totalVocab = notebooks.reduce((s, n) => s + (n.vocabCount || 0), 0)
  const totalSentence = notebooks.reduce((s, n) => s + (n.sentenceCount || 0), 0)
  const bestNb = notebooks.length ? notebooks.reduce((a, b) => (a.dueVocabCount + a.dueSentenceCount) > (b.dueVocabCount + b.dueSentenceCount) ? a : b) : null
  const bestType = bestNb && bestNb.dueVocabCount >= bestNb.dueSentenceCount ? 'vocab' : 'sentence'
  const allDone = totalDue === 0 && (totalVocab + totalSentence) > 0

  return (
    <section className="deck-page">
      <header className="deck-hero">
        <div className="deck-hero-left"><h1>复习</h1><p>按主题归类词句，结合艾宾浩斯遗忘曲线高效巩固记忆</p></div>
        <div className="deck-hero-metrics">
          <div className="deck-metric"><strong className={totalDue > 0 ? 'is-due' : allDone ? 'is-done' : ''}>{totalDue}</strong><span>今日待复习</span></div>
          <span className="deck-metric-divider" aria-hidden="true" />
          <div className="deck-metric"><strong>{totalVocab}</strong><span>已收词汇</span></div>
          <span className="deck-metric-divider" aria-hidden="true" />
          <div className="deck-metric"><strong>{totalSentence}</strong><span>已收句子</span></div>
          {totalDue > 0 && bestNb ? <Link to={'/notebooks/' + bestNb.id + '/review?type=' + bestType} className="deck-hero-cta"><Icon name="play" size={14} /><span>开始今日复习</span></Link>
            : allDone ? <span className="deck-done-pill"><Icon name="check" size={15} /><span>今日已清空</span></span>
            : <button type="button" className="deck-hero-cta" onClick={() => openModal('create')}><Icon name="plus" size={15} /><span>新建复习本</span></button>}
        </div>
      </header>

      {offlineError && (
        <div className="offline-page-banner" role="status">
          <span>当前处于离线模式，复习本需联网同步查看</span>
          {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
        </div>
      )}

      <div className="deck-section-head"><h2>复习本（{notebooks.length}）</h2></div>

      {loading ? <div className="deck-loading">正在加载复习本…</div> : (
        <div className="deck-shelf">
          {notebooks.map((nb) => {
            const nbDue = (nb.dueVocabCount || 0) + (nb.dueSentenceCount || 0)
            return (
              <div key={nb.id} className={'deck-card ' + (selected?.id === nb.id ? 'active' : '')} onClick={() => selectNotebook(nb)}>
                <div className="deck-card-top">
                  <h3 className="deck-card-title">{nb.name}</h3>
                  <div className="deck-menu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="deck-menu-btn" aria-label="更多操作" onClick={() => setOpenMenuId((c) => c === nb.id ? null : nb.id)}><Icon name="moreHorizontal" size={17} /></button>
                    {openMenuId === nb.id && <div className="deck-menu-pop">
                      <button type="button" onClick={() => openModal('rename', nb, nb.name)}>重命名</button>
                      <button type="button" className="danger" onClick={() => openModal('delete', nb)}>删除复习本</button>
                    </div>}
                  </div>
                </div>
                <div className="deck-card-bottom"><span>{nb.vocabCount || 0} 词 · {nb.sentenceCount || 0} 句</span>{nbDue > 0 && <span className="deck-due-badge">待复习 {nbDue}</span>}</div>
              </div>
            )
          })}
          <button type="button" className="deck-card-add" onClick={() => openModal('create')}><Icon name="plus" size={18} /><span>新建复习本</span></button>
        </div>
      )}

      {selected && (
        <section className="deck-workspace">
          {detailLoading ? <div className="deck-loading">正在加载复习本内容…</div> : detail && <>
            <div className="deck-ws-header">
              <div className="deck-ws-title"><h2>{detail.notebook.name}</h2></div>
              <div className="deck-ws-controls">
                <div className="deck-segmented" role="tablist" aria-label="复习本内容类型">
                  <button type="button" role="tab" aria-selected={detailTab === 'sentence'} className={detailTab === 'sentence' ? 'active' : ''} onClick={() => selectDetailTab('sentence')}><Icon name="messageSquare" size={14} /><span>句子 ({detail.totalSentenceCount})</span></button>
                  <button type="button" role="tab" aria-selected={detailTab === 'vocab'} className={detailTab === 'vocab' ? 'active' : ''} onClick={() => selectDetailTab('vocab')}><Icon name="bookOpen" size={14} /><span>词汇 ({detail.totalVocabCount})</span></button>
                </div>
                {detailTab === 'sentence' && detail.sentences.length > 0 && <Link to={'/notebooks/' + selected.id + '/review?type=sentence'} className="deck-start-btn"><Icon name="play" size={13} /><span>{selected.dueSentenceCount > 0 ? '复习句子 (' + selected.dueSentenceCount + ')' : '开始句子练习'}</span></Link>}
                {detailTab === 'vocab' && detail.vocabs.length > 0 && <Link to={'/notebooks/' + selected.id + '/review?type=vocab'} className="deck-start-btn"><Icon name="play" size={13} /><span>{selected.dueVocabCount > 0 ? '复习词汇 (' + selected.dueVocabCount + ')' : '开始词汇练习'}</span></Link>}
              </div>
            </div>

            {detailTab === 'sentence' ? (detail.sentences.length === 0 ? (
              <div className="deck-empty-box"><h3>这个复习本还没有句子</h3><p>在课程播放页或「收藏」页点击加入复习本，即可开始卡片复习</p></div>
            ) : (
              <div className="deck-sentence-list">{detail.sentences.map((s) => (
                <article key={s.notebookItemId} className="deck-quote-card">
                  <p className="deck-quote-en">{s.en}</p>{s.cn && <p className="deck-quote-cn">{s.cn}</p>}
                  <footer className="deck-item-footer">
                    <span className="deck-source-chip">EP {s.episode} · {s.title}</span>
                    <div className="deck-item-actions">
                      {s.episode > 0 && Number.isInteger(s.subIndex) ? (
                        <button type="button" className="deck-study-link" onClick={() => setPreviewState({ open: true, term: '', singleClip: { episode: s.episode, subIndex: s.subIndex } })}><Icon name="play" size={12} />预览</button>
                      ) : (
                        <Link to={'/episode/' + s.episode} state={{ fromLabel: '返回复习本', fromPath: selected ? `/notebooks?notebookId=${selected.id}&tab=${detailTab}` : '/notebooks' }} className="deck-study-link"><Icon name="play" size={12} />原视频</Link>
                      )}
                      <button type="button" className="deck-remove-btn" aria-label="移出复习本" title="移出复习本" onClick={() => openModal('deleteItem', { type: 'sentence', id: s.notebookItemId })}><Icon name="trash2" size={14} /></button>
                    </div>
                  </footer>
                </article>
              ))}</div>
            )) : (detail.vocabs.length === 0 ? (
              <div className="deck-empty-box"><h3>这个复习本还没有词汇</h3><p>在课程中点词查释义后点击「加入复习本」，即可收进这里</p></div>
            ) : (
              <div className="deck-vocab-grid">{detail.vocabs.map((v) => (
                <article key={v.notebookItemId} className="deck-vocab-card">
                  <div className="deck-vocab-head">
                    <div><span className="deck-vocab-word">{v.word}</span>{v.phonetic && <span className="deck-vocab-phonetic">/{v.phonetic.replace(/^\/|\/$/g, '')}/</span>}</div>
                    <button type="button" className="deck-audio-btn" title="播放发音" aria-label={'播放 ' + v.word + ' 发音'} onClick={(e) => { e.stopPropagation(); playWordAudio(v.word, audioRef) }}><Icon name="volume2" size={14} /></button>
                  </div>
                  <p className="deck-vocab-meaning">{v.meaning || '进入原课程查看语境释义'}</p>
                  <footer className="deck-item-footer compact">
                    <span className="deck-source-chip">EP {v.episode}</span>
                    <div className="deck-item-actions">
                      <button type="button" className="deck-study-link" onClick={() => setPreviewState({ open: true, term: v.word, singleClip: null })}>语境</button>
                      <button type="button" className="deck-remove-btn" aria-label="移出复习本" title="移出复习本" onClick={() => openModal('deleteItem', { type: 'vocab', id: v.notebookItemId })}><Icon name="trash2" size={14} /></button>
                    </div>
                  </footer>
                </article>
              ))}</div>
            ))}
          </>}
        </section>
      )}

      {modal && (
        <div className="deck-modal-overlay" onClick={closeModal}>
          <div className="deck-modal" onClick={(e) => e.stopPropagation()}>
            <h3>{modal.type === 'create' ? '新建复习本' : modal.type === 'rename' ? '重命名复习本' : modal.type === 'delete' ? '删除复习本' : '移出' + (modal.target?.type === 'sentence' ? '句子' : '词汇')}</h3>
            {(modal.type === 'create' || modal.type === 'rename') ? (
              <input autoFocus value={modalInput} onChange={(e) => setModalInput(e.target.value)} placeholder={modal.type === 'create' ? '例如：日常口语、旅行高频词…' : '输入新名称…'} onKeyDown={(e) => e.key === 'Enter' && submitModal()} />
            ) : (
              <p className="deck-modal-desc">{modal.type === 'delete' ? '确定删除《' + modal.target?.name + '》吗？本内的词句条目会被移出，原课程和历史学习记录不受影响。' : '确定把这条' + (modal.target?.type === 'sentence' ? '句子' : '词汇') + '从当前复习本移出吗？'}</p>
            )}
            <div className="deck-modal-actions">
              <button type="button" className="deck-btn-cancel" onClick={closeModal}>取消</button>
              {(modal.type === 'create' || modal.type === 'rename')
                ? <button type="button" className="deck-btn-primary" onClick={submitModal} disabled={modalBusy || !modalInput.trim()}>{modalBusy ? (modal.type === 'create' ? '创建中…' : '保存中…') : (modal.type === 'create' ? '创建' : '保存')}</button>
                : <button type="button" className="deck-btn-danger" onClick={submitModal} disabled={modalBusy}>{modal.type === 'delete' ? '确认删除' : '确认移出'}</button>}
            </div>
          </div>
        </div>
      )}
      <ContextClipsModal open={previewState.open} term={previewState.term} singleClip={previewState.singleClip} onClose={closePreview} />
    </section>
  )
}
