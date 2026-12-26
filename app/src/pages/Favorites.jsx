import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { Icon } from '../components/Icons.jsx'
import ContextClipsModal from '../components/ContextClipsModal.jsx'
import { BRAND } from '../config/brand.js'
import { findVocabEntry, loadVideoLookupMaps, playWordAudio, stripItemPrefix, unwrap } from '../lib/media-utils.js'
import { isDeviceOffline, supportsOfflineCache } from '../lib/native.js'
import './Favorites.css'

function processData(favorites, vMap, tMap, vcbMap) {
  const res = { videos: [], sentences: [], vocab: [] }
  if (!Array.isArray(favorites)) return res
  for (const item of favorites) {
    const vid = item.video_id, v = vMap[vid]
    if (item.item_type === 'video') {
      res.videos.push({ id: item.id, video_id: vid, episode: v?.episode, title: v?.title, cover: v?.cover, duration: v?.duration, author: v?.author, level: v?.level, category: v?.category, accent: v?.accent })
    } else if (item.item_type === 'sentence') {
      const sid = stripItemPrefix(item.item_id), tr = tMap[vid]?.[sid]
      res.sentences.push({ id: item.id, itemId: item.item_id, video_id: vid, text: tr?.text || '', cn: tr?.cn || '', subIndex: tr?._index, episode: v?.episode, videoTitle: v?.title })
    } else if (item.item_type === 'vocab') {
      const vcbId = stripItemPrefix(item.item_id), vb = findVocabEntry(vcbMap, vid, item.item_id)
      res.vocab.push({ id: item.id, itemId: item.item_id, video_id: vid, word: vb?.word || vcbId.replace(/^v:/, ''), phonetic: vb?.ipa_us || vb?.ipa_uk || '', meaning: vb?.meaning || '', vocabIndex: vb?._index, episode: v?.episode, videoTitle: v?.title })
    }
  }
  return res
}

export default function Favorites() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const audioRef = useRef(null)
  const initTab = searchParams.get('tab')
  const [tab, setTab] = useState(['videos', 'sentences', 'vocab', 'words'].includes(initTab) ? (initTab === 'vocab' ? 'words' : initTab) : 'videos')
  const selectTab = (next) => {
    setTab(next)
    setSearchParams(next === 'videos' ? {} : { tab: next }, { replace: true })
  }
  const [keyword, setKeyword] = useState('')
  const [raw, setRaw] = useState([])
  const [videoMap, setVideoMap] = useState({})
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(false)
  const [notebooks, setNotebooks] = useState([])
  const [notebooksLoading, setNotebooksLoading] = useState(false)
  const [notebookTarget, setNotebookTarget] = useState(null)
  const [notebookName, setNotebookName] = useState('')
  const [notebookBusy, setNotebookBusy] = useState(false)
  const [notebookMessage, setNotebookMessage] = useState('')
  const [previewState, setPreviewState] = useState({ open: false, term: '', singleClip: null })
  const closePreview = useCallback(() => setPreviewState({ open: false, term: '', singleClip: null }), [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const favs = unwrap(await api.getFavorites())
        const list = Array.isArray(favs) ? favs : favs?.favorites || []
        if (cancelled) return
        setOfflineError(false)
        setRaw(list)
        const maps = await loadVideoLookupMaps(list.map((f) => f.video_id))
        if (!cancelled) setVideoMap({ v: maps.vMap, t: maps.tMap, vcb: maps.vcbMap })
      } catch (err) {
        if (!cancelled && (err?.offline || isDeviceOffline())) setOfflineError(true)
      } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [])

  const data = useMemo(() => processData(raw, videoMap.v || {}, videoMap.t || {}, videoMap.vcb || {}), [raw, videoMap])
  const tabMeta = [
    { id: 'videos', label: '视频', icon: 'play', count: data.videos.length },
    { id: 'sentences', label: '句子', icon: 'messageSquare', count: data.sentences.length },
    { id: 'words', label: '词汇', icon: 'bookOpen', count: data.vocab.length },
  ]
  const currentTab = tabMeta.find((t) => t.id === tab) || tabMeta[0]
  const activeData = useMemo(() => {
    const base = data[tab === 'words' ? 'vocab' : tab === 'sentences' ? 'sentences' : 'videos'] || []
    const q = keyword.trim().toLowerCase()
    return q ? base.filter((i) => [i.title, i.author, i.category, i.text, i.cn, i.word, i.meaning, i.videoTitle].filter(Boolean).join(' ').toLowerCase().includes(q)) : base
  }, [data, keyword, tab])

  const removeFav = async (id, e) => {
    e?.preventDefault?.(); e?.stopPropagation?.()
    setRaw((prev) => prev.filter((i) => i.id !== id))
    try { await api.removeFavorite(id) } catch {}
  }
  const favReturnState = { fromLabel: '返回收藏', fromPath: tab === 'videos' ? '/favorites' : '/favorites?tab=' + tab }
  const goStudy = (item, type) => {
    const resolved = type === 'sentence' ? item.subIndex : item.vocabIndex
    const m = String(item.itemId ?? '').match(/^(\d+)/)
    const idx = Number.isInteger(resolved) ? resolved : (m ? Number.parseInt(m[1], 10) : 0)
    if (type === 'sentence' && item.episode > 0 && Number.isInteger(idx)) {
      setPreviewState({ open: true, term: '', singleClip: { episode: item.episode, subIndex: idx } })
      return
    }
    if (type === 'vocab' && item.word) {
      setPreviewState({ open: true, term: item.word, singleClip: null })
      return
    }
    navigate('/episode/' + item.episode + '?mode=intensive&type=' + type + '&index=' + idx, { state: favReturnState })
  }
  const closeNotebook = () => { if (!notebookBusy) { setNotebookTarget(null); setNotebookName(''); setNotebookMessage('') } }
  const openNotebook = async (item, itemType) => {
    setNotebookTarget({ itemType, itemId: item.itemId, videoId: item.video_id })
    setNotebookMessage(''); setNotebooksLoading(true)
    try {
      const list = unwrap(await api.getNotebooks())
      setNotebooks(Array.isArray(list) ? list : list?.notebooks || [])
    } catch { setNotebooks([]); setNotebookMessage('加载复习本失败，请重试') }
    finally { setNotebooksLoading(false) }
  }
  const runNotebookAdd = async (fn) => {
    if (!notebookTarget || notebookBusy) return
    setNotebookBusy(true); setNotebookMessage('')
    try { setNotebookMessage(await fn()); window.setTimeout(closeNotebook, 700) }
    catch (err) { setNotebookMessage(err.message || '操作失败') }
    finally { setNotebookBusy(false) }
  }
  const addToNotebook = (nb) => runNotebookAdd(async () => {
    await api.addNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
    return '已加入《' + nb.name + '》'
  })
  const createAndAdd = () => notebookName.trim() && runNotebookAdd(async () => {
    const nb = unwrap(await api.createNotebook(notebookName.trim()), null)
    if (!nb?.id) throw new Error('创建复习本失败')
    await api.addNotebookItem(nb.id, notebookTarget.itemType, notebookTarget.itemId, notebookTarget.videoId)
    return '已创建并加入《' + nb.name + '》'
  })

  return (
    <section className="lib-page">
      <header className="lib-hero">
        <div className="lib-hero-copy"><h1>收藏</h1><p>随手标星的课程、地道表达与高频词汇，随时整理进复习本</p></div>
        <div className="lib-filter-box">
          <Icon name="search" size={15} />
          <input type="search" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={'筛选' + currentTab.label + '…'} aria-label={'筛选' + currentTab.label} />
          {keyword && <button type="button" className="lib-filter-clear" aria-label="清空筛选" onClick={() => setKeyword('')}><Icon name="x" size={14} /></button>}
        </div>
      </header>

      {offlineError && (
        <div className="offline-page-banner" role="status">
          <span>当前处于离线模式，收藏列表需联网查看</span>
          {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
        </div>
      )}

      <div className="lib-toolbar"><div className="lib-segmented" role="tablist" aria-label="收藏分类">
        {tabMeta.map(({ id, label, icon, count }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => selectTab(id)}>
            <Icon name={icon} size={15} /><span>{label}</span><span className="lib-tab-count">{count}</span>
          </button>
        ))}
      </div></div>

      {loading ? <div className="lib-loading">正在整理收藏内容…</div> : activeData.length === 0 ? (
        <div className="lib-empty">
          <div className="lib-empty-icon"><Icon name={currentTab.icon} size={24} /></div>
          <h3>{keyword ? '未找到包含「' + keyword + '」的' + currentTab.label : '还没有收藏' + currentTab.label}</h3>
          <p>{keyword ? '试试换一个英文关键词或清空筛选' : '在课程播放页点击星标即可将好内容收入这里'}</p>
          {!keyword && <Link to="/" className="lib-empty-cta"><Icon name="play" size={14} />去首页逛逛</Link>}
        </div>
      ) : tab === 'videos' ? (
        <div className="lib-video-grid">{activeData.map((item) => (
          <Link to={'/episode/' + (item.episode || item.video_id)} state={favReturnState} className="lib-video-card" key={item.id}>
            <div className="lib-video-cover">
              <img src={item.cover} alt={item.title} loading="lazy" />
              <span className="lib-ep-pill">EP {item.episode}</span>
              <span className="lib-dur-pill">{item.duration || '--:--'}</span>
              <button type="button" className="lib-card-unfav" title="取消收藏" aria-label="取消收藏" onClick={(e) => removeFav(item.id, e)}><Icon name="trash2" size={14} /></button>
            </div>
            <div className="lib-video-body">
              <h3>{item.title}</h3>
              <div className="lib-video-meta"><span>@{(item.author || BRAND.name).replace(/^@+/, '')}</span><span className="lib-stars">{'★'.repeat(Number(item.level || 0))}</span></div>
              <div className="lib-tags"><span>{item.category || '日常'}</span><span>{item.accent || '美音'}</span></div>
            </div>
          </Link>
        ))}</div>
      ) : tab === 'sentences' ? (
        <div className="lib-sentence-list">{activeData.map((item) => (
          <article className="lib-quote-card" key={item.id}>
            <div className="lib-quote-body"><p className="lib-quote-en">{item.text}</p>{item.cn && <p className="lib-quote-cn">{item.cn}</p>}</div>
            <footer className="lib-card-footer">
              <span className="lib-source-chip">EP {item.episode} · {item.videoTitle}</span>
              <div className="lib-card-actions">
                <button type="button" className="lib-btn-ghost" onClick={() => openNotebook(item, 'sentence')}><Icon name="bookOpen" size={14} />加入复习本</button>
                <button type="button" className="lib-btn-accent" onClick={() => goStudy(item, 'sentence')}><Icon name="play" size={13} />预览原句</button>
                <button type="button" className="lib-btn-icon" title="移除收藏" aria-label="移除收藏" onClick={(e) => removeFav(item.id, e)}><Icon name="trash2" size={15} /></button>
              </div>
            </footer>
          </article>
        ))}</div>
      ) : (
        <div className="lib-vocab-grid">{activeData.map((item) => (
          <article className="lib-vocab-card" key={item.id}>
            <div className="lib-vocab-head">
              <div className="lib-vocab-title"><h3>{item.word}</h3>{item.phonetic && <span className="lib-phonetic">/{item.phonetic.replace(/^\/|\/$/g, '')}/</span>}</div>
              <button type="button" className="lib-audio-btn" title="播放发音" aria-label={'播放 ' + item.word + ' 发音'} onClick={(e) => { e.stopPropagation(); playWordAudio(item.word, audioRef) }}><Icon name="volume2" size={15} /></button>
            </div>
            <p className="lib-vocab-meaning">{item.meaning || '点击进入课程查看语境释义'}</p>
            <footer className="lib-card-footer compact">
              <span className="lib-source-chip">EP {item.episode}</span>
              <div className="lib-card-actions">
                <button type="button" className="lib-btn-ghost" onClick={() => openNotebook(item, 'vocab')}><Icon name="plus" size={14} />复习本</button>
                <button type="button" className="lib-btn-accent" onClick={() => goStudy(item, 'vocab')}>语境</button>
                <button type="button" className="lib-btn-icon" title="移除收藏" aria-label="移除收藏" onClick={(e) => removeFav(item.id, e)}><Icon name="trash2" size={14} /></button>
              </div>
            </footer>
          </article>
        ))}</div>
      )}

      {notebookTarget && (
        <div className="lib-modal-overlay" onClick={closeNotebook}>
          <div className="lib-modal" role="dialog" aria-modal="true" aria-label="加入复习本" onClick={(e) => e.stopPropagation()}>
            <header><h2>加入复习本</h2><button type="button" className="lib-modal-close" aria-label="关闭" onClick={closeNotebook}><Icon name="x" size={18} /></button></header>
            <div className="lib-modal-create">
              <input value={notebookName} onChange={(e) => setNotebookName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') createAndAdd() }} placeholder="输入新复习本名称…" />
              <button type="button" disabled={notebookBusy || !notebookName.trim()} onClick={createAndAdd}>创建并加入</button>
            </div>
            {notebooksLoading ? <p className="lib-modal-hint">正在加载复习本…</p> : (
              <div className="lib-modal-list">{notebooks.map((nb) => <button type="button" key={nb.id} disabled={notebookBusy} onClick={() => addToNotebook(nb)}><Icon name="bookOpen" size={15} /><span>{nb.name}</span></button>)}</div>
            )}
            {notebookMessage && <p className="lib-modal-msg">{notebookMessage}</p>}
          </div>
        </div>
      )}
      <ContextClipsModal open={previewState.open} term={previewState.term} singleClip={previewState.singleClip} onClose={closePreview} />
    </section>
  )
}
