import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { escapeRegex, unwrap } from '../lib/media-utils.js'
import { formatPlaybackTime } from '../lib/episode-player.js'
import { isDeviceOffline } from '../lib/native.js'
import { Icon } from '../components/Icons.jsx'
import OfflineBanner from '../components/OfflineBanner.jsx'
import { readClipsResume } from '../lib/navigation.js'
import './Search.css'

const ContextClipsModal = lazy(() => import('../components/ContextClipsModal.jsx'))

function highlightText(text, term) {
  const content = String(text || ''), q = String(term || '').trim()
  if (!q) return content
  return content.split(new RegExp('(' + escapeRegex(q) + ')', 'gi')).map((part, i) =>
    part.toLocaleLowerCase() === q.toLocaleLowerCase() ? <mark key={part + '-' + i}>{part}</mark> : part
  )
}

export default function Search() {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState(params.get('q') || '')
  const [result, setResult] = useState({ items: [], total: 0, videoCount: 0 })
  const [loading, setLoading] = useState(false)
  const [offlineError, setOfflineError] = useState(() => isDeviceOffline())
  const [clipsState, setClipsState] = useState(() => {
    const resumed = readClipsResume(location.pathname + location.search)
    return resumed ? { open: true, term: resumed.term, initialClipId: '' } : { open: false, term: '', initialClipId: '' }
  })

  useEffect(() => {
    const term = params.get('q') || ''
    setQuery(term)
    if (!term.trim()) return
    let active = true
    setLoading(true)
    api.search(term).then((raw) => {
      if (!active) return
      setOfflineError(false)
      const r = unwrap(raw, {})
      const items = r.results || r.items || []
      setResult({ items, total: r.total_hits || r.total || items.length, videoCount: r.video_count || items.length })
    }).catch((err) => {
      if (active) {
        setResult({ items: [], total: 0, videoCount: 0 })
        if (err?.offline || isDeviceOffline()) setOfflineError(true)
      }
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [params])

  const activeQuery = params.get('q') || ''
  const submit = (e) => { e.preventDefault(); const t = query.trim(); if (t) setParams({ q: t }) }
  const clearSearch = () => { setQuery(''); setResult({ items: [], total: 0, videoCount: 0 }); setParams({}) }
  const openClips = (initialClipId = '') => {
    if (!activeQuery.trim()) return
    setClipsState({ open: true, term: activeQuery.trim(), initialClipId })
  }

  return (
    <section className="search-page">
      <form onSubmit={submit} className="search-form">
        <input className="search-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索字幕…" autoFocus />
        {query && <button type="button" className="search-clear" aria-label="清空" onClick={clearSearch}>×</button>}
        <button className="search-btn" type="submit">搜索</button>
      </form>
      {offlineError && <OfflineBanner text="当前处于离线模式，全库字幕搜索需联网使用" />}
      {activeQuery && (
        <div className="results-toolbar">
          <p className="results-count">{loading ? '搜索中…' : '找到 ' + result.total + ' 条字幕 · ' + result.videoCount + ' 个视频'}</p>
          {!loading && result.items.length > 0 && (
            <button type="button" className="results-clips-btn" onClick={() => openClips('')}>
              <Icon name="film" size={15} /><span>原声切片连播</span>
            </button>
          )}
        </div>
      )}
      {!loading && result.items.length > 0 && (
        <div className="results-list">{result.items.map((item) => {
          const returnState = { fromLabel: '返回搜索', fromPath: location.pathname + location.search }
          return (
          <article className="result-card" key={item.video_id || item.episode}>
            <Link to={'/episode/' + item.episode} state={returnState} className="result-video">
              {item.cover && <img src={item.cover} alt={item.title || '第' + item.episode + '期'} loading="lazy" />}
              <span className="result-video-copy"><span className="result-video-meta">第{item.episode}期 <b>命中 {item.hit_count || item.hits?.length || 0} 句</b></span><strong>{item.title}</strong></span>
            </Link>
            <div className="result-hits">{(item.hits || []).slice(0, 3).map((hit, idx) => {
              const sIdx = hit.sub_index ?? hit.subtitle_index ?? hit.index ?? idx
              const clipId = `${item.episode}:${sIdx}`
              return (
                <div className="result-hit-row" key={sIdx + '-' + idx}>
                  <Link className="result-hit" to={'/episode/' + item.episode + '?type=sentence&index=' + sIdx} state={returnState}>
                    <time>{formatPlaybackTime(hit.start_sec ?? hit.start)}</time>
                    <span><span className="result-hit-en">{highlightText(hit.en_text || hit.text, activeQuery)}</span><span className="result-hit-cn">{highlightText(hit.cn_text || hit.zh_text, activeQuery)}</span></span>
                  </Link>
                  <button type="button" className="result-hit-play" title="从这句开始切片连播" aria-label="原声切片播放" onClick={() => openClips(clipId)}>
                    <Icon name="play" size={13} />
                  </button>
                </div>
              )
            })}</div>
          </article>
          )
        })}</div>
      )}
      {!loading && activeQuery && result.items.length === 0 && <div className="empty-state"><h2>没有找到相关结果</h2><p>换一个英文单词或短语试试。</p></div>}
      {clipsState.open && (
        <Suspense fallback={null}>
          <ContextClipsModal
            open
            term={clipsState.term}
            initialClipId={clipsState.initialClipId}
            onClose={() => setClipsState((s) => ({ ...s, open: false }))}
          />
        </Suspense>
      )}
    </section>
  )
}
