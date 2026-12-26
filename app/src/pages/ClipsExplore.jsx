import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { unwrap } from '../lib/media-utils.js'
import { isDeviceOffline, supportsOfflineCache } from '../lib/native.js'
import { Icon } from '../components/Icons.jsx'
import ContextClipsModal from '../components/ContextClipsModal.jsx'
import './ClipsExplore.css'

const RECENT_KEY = 'echoclip_recent_clip_queries'

function readRecentQueries() {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(arr) ? arr.slice(0, 10) : []
  } catch { return [] }
}

function pushRecentQuery(q) {
  const clean = String(q || '').trim()
  if (!clean) return readRecentQueries()
  const next = [clean, ...readRecentQueries().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
  return next
}

export default function ClipsExplore() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQ = searchParams.get('q') || ''
  const urlTab = searchParams.get('tab') || 'all'
  const [input, setInput] = useState(urlQ)
  const [tab, setTab] = useState(['all', 'phrase', 'word'].includes(urlTab) ? urlTab : 'all')
  const [expressions, setExpressions] = useState([])
  const [totalCatalog, setTotalCatalog] = useState(0)
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(() => isDeviceOffline())
  const [recent, setRecent] = useState(readRecentQueries)
  const [activeTerm, setActiveTerm] = useState(urlQ)

  useEffect(() => {
    if (urlQ) {
      setInput(urlQ)
      setActiveTerm(urlQ)
      setRecent(pushRecentQuery(urlQ))
    }
  }, [urlQ])

  useEffect(() => {
    let active = true
    setLoading(true)
    api.getHotExpressions(48).then((raw) => {
      if (!active) return
      setOfflineError(false)
      const data = unwrap(raw, {})
      setExpressions(Array.isArray(data.expressions) ? data.expressions : [])
      setTotalCatalog(Number(data.total_catalog || 0))
    }).catch((err) => {
      if (active && (err?.offline || isDeviceOffline())) setOfflineError(true)
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const selectTab = (nextTab) => {
    setTab(nextTab)
    const next = {}
    if (nextTab !== 'all') next.tab = nextTab
    if (activeTerm) next.q = activeTerm
    setSearchParams(next, { replace: true })
  }

  const openTerm = (term) => {
    const clean = String(term || '').trim()
    if (!clean) return
    setInput(clean)
    setActiveTerm(clean)
    setRecent(pushRecentQuery(clean))
    const next = { q: clean }
    if (tab !== 'all') next.tab = tab
    setSearchParams(next, { replace: true })
  }

  const closeModal = () => {
    setActiveTerm('')
    const next = tab !== 'all' ? { tab } : {}
    setSearchParams(next, { replace: true })
  }

  const filtered = useMemo(() => {
    if (tab === 'phrase') return expressions.filter((e) => e.is_phrase)
    if (tab === 'word') return expressions.filter((e) => !e.is_phrase)
    return expressions
  }, [expressions, tab])

  return (
    <section className="ce-page">
      <header className="ce-hero">
        <div className="ce-hero-copy">
          <div className="ce-eyebrow"><Icon name="film" size={14} /><span>原声视频语境广场</span></div>
          <h1>听老外在真实视频里怎么用每个表达</h1>
          <p>输入任意英文单词或短语，瞬时检索全库 {totalCatalog ? `${totalCatalog.toLocaleString()} 精编词条与 ` : ''}近万句真实视频切片，按口音连续播放。</p>
        </div>
        <form className="ce-search-form" onSubmit={(e) => { e.preventDefault(); openTerm(input) }}>
          <div className="ce-search-field">
            <Icon name="search" size={16} className="ce-search-icon" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="搜索英文单词或短语，如 figure out…" aria-label="输入英文表达搜索原声视频切片" />
            {input && <button type="button" className="ce-clear-btn" aria-label="清空" onClick={() => setInput('')}><Icon name="x" size={15} /></button>}
          </div>
          <button type="submit" className="ce-search-submit"><Icon name="play" size={14} /><span>切片连播</span></button>
        </form>
        {recent.length > 0 && (
          <div className="ce-recent-row">
            <span className="ce-recent-label">最近探索：</span>
            {recent.map((r) => (
              <button key={r} type="button" className="ce-recent-chip" onClick={() => openTerm(r)}>{r}</button>
            ))}
          </div>
        )}
      </header>

      {offlineError && (
        <div className="offline-page-banner" role="status">
          <span>当前处于离线模式，全库原声语境检索需联网使用</span>
          {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
        </div>
      )}

      <div className="ce-section-head">
        <div className="ce-section-title">
          <h2>全库高频地道表达</h2>
          <span>点击任意卡片立即连播多集母语者原声切片</span>
        </div>
        <div className="ce-tabs" role="tablist" aria-label="筛选表达类型">
          {[['all', '全部'], ['phrase', '地道短语'], ['word', '高频单词']].map(([id, lbl]) => (
            <button key={id} type="button" className={`ce-tab-btn${tab === id ? ' active' : ''}`} onClick={() => selectTab(id)}>{lbl}</button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="ce-loading">正在加载高频原声表达…</div>
      ) : (
        <div className="ce-grid">
          {filtered.map((item) => (
            <button key={item.word} type="button" className="ce-card" onClick={() => openTerm(item.word)}>
              <div className="ce-card-top">
                <strong className="ce-card-word">{item.word}</strong>
                <span className="ce-card-count"><Icon name="play" size={11} />{Number(item.clip_episode_count) > 0 ? item.clip_episode_count : item.episode_count} 集</span>
              </div>
              <p className="ce-card-meaning">{item.meaning || '点击查看真实语境'}</p>
              <div className="ce-card-foot">
                <span className="ce-card-type">{item.type}</span>
                <span className="ce-card-cta">连播切片 →</span>
              </div>
            </button>
          ))}
        </div>
      )}

      <ContextClipsModal open={Boolean(activeTerm)} term={activeTerm} onClose={closeModal} />
    </section>
  )
}
