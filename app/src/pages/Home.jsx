import { Link, useSearchParams } from 'react-router-dom'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import api, { isSoftOffline, resetOfflineCooldown } from '../services/api'
import { Icon } from '../components/Icons.jsx'
import { unwrap } from '../lib/media-utils.js'
import { listOfflineCache, subscribeOfflineEvents, supportsOfflineCache } from '../lib/native.js'
import './Home.css'

const categories = ['全部', '成长', '日常', '职场', '旅行', '美食', '文化', '健康', '科技', '时尚', '娱乐']
const initialFilters = { category: '全部', accent: '全部', gender: '全部', sort: 'desc' }
const INITIAL_RENDER_COUNT = 24
const RENDER_BATCH_SIZE = 36

let lastHomeSnap = null

function readOfflineVideos() {
  const items = (listOfflineCache().items || []).filter((i) => i.status === 'cached')
  return items.map((i) => ({
    id: i.episode,
    episode: i.episode,
    title: i.title || `第 ${i.episode} 期`,
    cover: i.localCoverUrl || i.cover || '',
    duration: i.duration || '--:--',
    category: i.category || '已缓存',
    accent: i.accent || '离线',
    level: Number(i.level || 0),
  }))
}

let episodeChunkPreloaded = false
const prefetchedEpisodes = new Set()
let hoverTimer = null

function prefetchEpisode(ep) {
  if (!episodeChunkPreloaded) {
    episodeChunkPreloaded = true
    import('./Episode.jsx').catch(() => { episodeChunkPreloaded = false })
  }
  if (ep && !prefetchedEpisodes.has(ep)) {
    prefetchedEpisodes.add(ep)
    api.getVideoByEpisode(ep).catch(() => { prefetchedEpisodes.delete(ep) })
  }
}

function schedulePrefetch(ep) {
  if (hoverTimer) window.clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => prefetchEpisode(ep), 65)
}

function cancelPrefetch() {
  if (hoverTimer) { window.clearTimeout(hoverTimer); hoverTimer = null }
}

const VideoCard = memo(function VideoCard({ video, learned = false, cached = false, eager = false }) {
  const cover = video.cover || video.cover_url || ''
  const stars = Math.max(0, Math.min(5, Number(video.level || video.difficulty || 0)))
  return (
    <Link
      to={'/episode/' + video.episode}
      className={'video-card ' + (learned ? 'is-learned' : '')}
      onMouseEnter={() => schedulePrefetch(video.episode)}
      onMouseLeave={cancelPrefetch}
      onFocus={() => prefetchEpisode(video.episode)}
    >
      <div className="video-cover">
        {cover ? <img src={cover} alt={video.title || ''} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding="async" /> : <div className="cover-placeholder" />}
        <span className="episode-badge">EP {video.episode}</span>
        {cached && <span className={'cached-badge' + (learned ? ' has-learned' : '')}><Icon name="hardDrive" size={11} />已缓存</span>}
        {learned && <span className="learned-badge"><Icon name="check" size={11} />已学</span>}
        <span className="duration-badge">{video.duration || '--:--'}</span>
        <span className="cover-play-pill" aria-hidden="true"><Icon name="play" size={18} /></span>
        <div className="study-line" />
      </div>
      <div className="video-card-body">
        <div className="card-meta">
          <h2>{video.title}</h2>
          <div className="card-footer">
            <div className="pills"><span>{video.category || '日常'}</span><span>{video.accent || '美音'}</span></div>
            {stars > 0 && <b className="difficulty-stars" aria-label={'难度 ' + stars + ' 星'}>{'★'.repeat(stars)}</b>}
          </div>
        </div>
      </div>
    </Link>
  )
})

export default function Home() {
  const [searchParams, setSearchParams] = useSearchParams()
  const authorFilter = searchParams.get('author') || ''
  const offlineSupported = useMemo(() => supportsOfflineCache(), [])
  const initialOffline = offlineSupported && isSoftOffline()
  const initialCachedList = useMemo(() => (initialOffline ? readOfflineVideos() : []), [initialOffline])
  const [filters, setFilters] = useState(() => ({ ...initialFilters, ...(authorFilter ? { author: authorFilter } : {}) }))
  const [videos, setVideos] = useState(() => (initialOffline ? initialCachedList : (lastHomeSnap?.videos || [])))
  const [progress, setProgress] = useState(() => (initialOffline ? { total: initialCachedList.length, learned: 0 } : (lastHomeSnap?.progress || { total: 0, learned: 0 })))
  const [learnedIds, setLearnedIds] = useState(() => (lastHomeSnap?.learnedIds ? new Set(lastHomeSnap.learnedIds) : new Set()))
  const [recentCourse, setRecentCourse] = useState(() => (initialOffline ? null : (lastHomeSnap?.recentCourse || null)))
  const [loading, setLoading] = useState(() => !initialOffline && !(lastHomeSnap?.videos?.length > 0))
  const [showFilter, setShowFilter] = useState(false)
  const [visibleCount, setVisibleCount] = useState(INITIAL_RENDER_COUNT)
  const [offlineMode, setOfflineMode] = useState(initialOffline)
  const [cachedEpisodes, setCachedEpisodes] = useState(() => {
    if (!supportsOfflineCache()) return new Set()
    return new Set((listOfflineCache().items || []).filter((i) => i.status === 'cached').map((i) => Number(i.episode)))
  })
  const sentinelRef = useRef(null)

  useEffect(() => {
    if (!offlineSupported) return undefined
    const refresh = () => setCachedEpisodes(new Set((listOfflineCache().items || []).filter((i) => i.status === 'cached').map((i) => Number(i.episode))))
    refresh()
    return subscribeOfflineEvents(refresh)
  }, [offlineSupported])

  useEffect(() => { setVisibleCount(INITIAL_RENDER_COUNT) }, [filters])

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || visibleCount >= videos.length) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) setVisibleCount((c) => Math.min(videos.length, c + RENDER_BATCH_SIZE))
    }, { rootMargin: '900px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [videos.length, visibleCount])

  useEffect(() => {
    const nextAuthor = authorFilter || undefined
    setFilters((cur) => cur.author === nextAuthor ? cur : { ...cur, author: nextAuthor })
  }, [authorFilter])

  const load = useCallback(async (forceRetry = false) => {
    if (forceRetry) resetOfflineCooldown()
    if (offlineSupported && isSoftOffline()) {
      const cachedList = readOfflineVideos()
      setOfflineMode(true)
      setVideos(cachedList)
      setProgress({ total: cachedList.length, learned: 0 })
      setRecentCourse(null)
      setLoading(false)
      return
    }
    const showSkeleton = forceRetry || !lastHomeSnap?.videos?.length
    if (showSkeleton) setLoading(true)
    try {
      const reqOpts = offlineSupported ? { timeoutMs: 3000 } : {}
      const [videoRes, progRes, recentRes] = await Promise.all([
        api.getVideos(filters, reqOpts),
        api.getProgress().catch(() => null),
        api.getRecentLearning().catch(() => null),
      ])
      setOfflineMode(false)
      const list = unwrap(videoRes)
      const videoList = Array.isArray(list) ? list : list?.videos || []
      setVideos(videoList)

      const data = unwrap(progRes)
      const records = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
      const completedIds = new Set(
        records
          .filter((i) => i && Number(i.completed) === 1 && (i.item_type === undefined || i.item_type === 'video'))
          .map((i) => i.video_id ?? i.item_id)
          .filter((id) => id !== undefined && id !== null && id !== '')
          .map(String),
      )
      setLearnedIds(completedIds)
      const totalFromApi = Number(progRes?.total_videos || (!Array.isArray(data) && data ? (data.total_videos || data.total) : 0) || 0)
      const nextProgress = { total: totalFromApi || videoList.length, learned: completedIds.size }
      setProgress(nextProgress)

      const recentList = unwrap(recentRes)
      const latest = Array.isArray(recentList) && recentList.length > 0 ? recentList[0] : null
      const nextRecent = latest?.episode ? { episode: latest.episode, lastSentence: Number(latest.last_sentence || 0), title: latest.title || '' } : null
      setRecentCourse(nextRecent)
      if (!filters.author && filters.category === '全部' && !filters.difficulty && filters.accent === '全部' && filters.gender === '全部' && filters.sort === 'desc') {
        lastHomeSnap = { videos: videoList, progress: nextProgress, learnedIds: [...completedIds], recentCourse: nextRecent }
      }
    } catch {
      if (offlineSupported) {
        const cachedList = readOfflineVideos()
        setOfflineMode(true)
        setVideos(cachedList)
        setProgress({ total: cachedList.length, learned: 0 })
        setRecentCourse(null)
      } else {
        setVideos([])
      }
    } finally { setLoading(false) }
  }, [filters, offlineSupported])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const onOnline = () => load(true)
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [load])

  const remaining = Math.max(progress.total - progress.learned, 0)
  const rawPct = progress.total ? (progress.learned / progress.total) * 100 : 0
  const percent = progress.learned === 0 ? 0 : Math.max(1, Math.round(rawPct))
  const percentLabel = progress.learned === 0 ? '0%' : (rawPct < 1 ? '<1%' : Math.round(rawPct) + '%')
  const continueEp = recentCourse?.episode || videos[0]?.episode || progress.total || 1
  const continueHref = recentCourse && recentCourse.lastSentence > 0
    ? '/episode/' + continueEp + '?type=sentence&index=' + recentCourse.lastSentence
    : '/episode/' + continueEp
  const continueLabel = (recentCourse ? '继续学习' : '开始学习') + ' · 第 ' + continueEp + ' 期'
  const activeFilterCount = (filters.sort !== 'desc' ? 1 : 0) + ((filters.difficulty || '') !== '' ? 1 : 0) + (filters.accent !== '全部' ? 1 : 0) + (filters.gender !== '全部' ? 1 : 0)

  const clearAuthorFilter = () => { const n = new URLSearchParams(searchParams); n.delete('author'); setSearchParams(n) }
  const setFilter = (k, v) => setFilters((old) => ({ ...old, [k]: v }))

  return (
    <section className="home-page">
      <header className="home-summary">
        <div className="summary-left">
          <div className="progress-ring" style={{ '--pct': percent }}><span>{percentLabel}</span></div>
          <div className="summary-stats">
            <div className="stat-item"><strong>{progress.total}</strong><span>总期数</span></div>
            <div className="stat-divider" />
            <div className="stat-item learned"><strong>{progress.learned}</strong><span>已学习</span></div>
            <div className="stat-divider" />
            <div className="stat-item remaining"><strong>{remaining}</strong><span>待学习</span></div>
          </div>
        </div>
        <Link to={continueHref} className="continue-learning" onMouseEnter={() => schedulePrefetch(continueEp)} onMouseLeave={cancelPrefetch} onFocus={() => prefetchEpisode(continueEp)}><Icon name="play" size={14} /><span>{continueLabel}</span></Link>
      </header>

      {offlineMode && (
        <div className="offline-home-banner" role="status">
          <span>当前处于离线模式 · 仅显示已缓存的 {videos.length} 集课程</span>
          <div className="offline-home-actions">
            <Link to="/settings/offline">缓存管理</Link>
            <button type="button" onClick={() => load(true)}>重试联网</button>
          </div>
        </div>
      )}

      {authorFilter && (
        <div className="author-filter-banner">
          <span>正在查看创作者 <strong>@{authorFilter}</strong> 的课程</span>
          <button type="button" onClick={clearAuthorFilter}><Icon name="x" size={14} /><span>清除筛选</span></button>
        </div>
      )}

      <div className="category-sticky-bar">
        <div className="category-strip">
          <div className="category-scroll" role="tablist" aria-label="课程分类">
            {categories.map((c) => (
              <button key={c} type="button" role="tab" aria-selected={filters.category === c} className={filters.category === c ? 'active' : ''} onClick={() => setFilter('category', c)}>{c}</button>
            ))}
          </div>
          <button type="button" className={'filter-toggle ' + (showFilter || activeFilterCount > 0 ? 'has-active' : '')} aria-expanded={showFilter} onClick={() => setShowFilter((v) => !v)}>
            <Icon name="slidersHorizontal" size={15} /><span>筛选</span>
            {activeFilterCount > 0 && <span className="filter-badge">{activeFilterCount}</span>}
          </button>
        </div>

        <div className={'filter-drawer ' + (showFilter ? 'open' : '')}>
          <div className="filter-panel">
            <div className="filter-item"><span className="filter-label">排序</span>
              <select value={filters.sort} onChange={(e) => setFilter('sort', e.target.value)}><option value="desc">最新优先</option><option value="asc">从第 1 期开始</option></select>
            </div>
            <div className="filter-item"><span className="filter-label">难度</span>
              <select value={filters.difficulty || ''} onChange={(e) => setFilter('difficulty', e.target.value)}>
                <option value="">全部难度</option><option value="1">★ 入门</option><option value="2">★★ 基础</option><option value="3">★★★ 进阶</option><option value="4">★★★★ 挑战</option><option value="5">★★★★★ 母语级</option>
              </select>
            </div>
            <div className="filter-item"><span className="filter-label">口音</span>
              <select value={filters.accent} onChange={(e) => setFilter('accent', e.target.value)}><option>全部</option><option>美音</option><option>英音</option><option>澳音</option><option>其他</option></select>
            </div>
            <div className="filter-item"><span className="filter-label">声音</span>
              <select value={filters.gender} onChange={(e) => setFilter('gender', e.target.value)}><option>全部</option><option>男</option><option>女</option><option>混合</option></select>
            </div>
            <div className="filter-panel-actions">
              <button type="button" className="reset-btn" onClick={() => setFilters(initialFilters)}>重置</button>
              <button type="button" className="filter-done-btn" onClick={() => setShowFilter(false)}>完成</button>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="video-grid">{Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="video-card skeleton-card"><div className="video-cover skeleton-box" /><div className="video-card-body"><div className="card-meta"><div className="skeleton-line w-85" /><div className="skeleton-line w-55" /></div></div></div>
        ))}</div>
      ) : videos.length === 0 ? (
        <div className="empty-feed"><Icon name="search" size={32} /><p>当前筛选条件下暂无课程</p><button type="button" onClick={() => setFilters(initialFilters)}>查看全部课程</button></div>
      ) : (
        <>
          <div className="video-grid">{videos.slice(0, visibleCount).map((v, idx) => <VideoCard key={v.id || v.episode} video={v} eager={idx < 4} cached={cachedEpisodes.has(Number(v.episode))} learned={learnedIds.has(String(v.id)) || learnedIds.has(String(v.episode))} />)}</div>
          {visibleCount < videos.length && <div ref={sentinelRef} aria-hidden="true" style={{ height: 1 }} />}
        </>
      )}
    </section>
  )
}
