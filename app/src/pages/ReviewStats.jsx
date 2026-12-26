import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { Icon } from '../components/Icons'
import { unwrap } from '../lib/media-utils.js'
import { isDeviceOffline, supportsOfflineCache } from '../lib/native.js'
import './ReviewStats.css'

function formatDayLabel(dateStr, index, totalDays) {
  if (index === 0) return '今天'
  if (index === 1) return '昨天'
  const p = String(dateStr || '').split('-')
  return p.length === 3 ? (totalDays > 7 ? Number(p[1]) + '/' + Number(p[2]) : Number(p[1]) + '-' + p[2]) : dateStr
}
const formatShortTime = (ts) => ts ? String(ts).replace('T', ' ').slice(5, 16) : ''

export default function ReviewStats() {
  const [rangeDays, setRangeDays] = useState(7)
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.getStats(rangeDays)
      .then((res) => { if (active) { setOfflineError(false); setStats(unwrap(res, null)) } })
      .catch((err) => { if (active) { setStats(null); if (err?.offline || isDeviceOffline()) setOfflineError(true) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [rangeDays])

  const daily = useMemo(() => stats?.daily || [], [stats])
  const chartDays = useMemo(() => [...daily].reverse(), [daily])
  const maxDaily = useMemo(() => Math.max(...daily.map((d) => d.total), 1), [daily])
  const periodTotal = useMemo(() => daily.reduce((s, d) => s + d.total, 0), [daily])

  const courses = stats?.courses || { total: 0, completed: 0, in_progress: 0, touched: 0 }
  const col = stats?.collection || { fav_videos: 0, fav_sentences: 0, fav_vocabs: 0, notebook_count: 0, notebook_vocabs: 0, notebook_sentences: 0, notes_count: 0 }
  const rev = stats?.review || { total_reviews: 0, period_reviews: 0, period_known: 0, mastered_count: 0, due_count: 0 }
  const recentEpisodes = stats?.recent_episodes || []

  const rawPct = courses.total > 0 ? (courses.completed / courses.total) * 100 : 0
  const pctLabel = rawPct === 0 ? '0%' : rawPct < 1 ? '<1%' : Math.round(rawPct) + '%'
  const circ = 2 * Math.PI * 34
  const offset = circ * (1 - Math.min(1, rawPct / 100))
  const favTotal = col.fav_videos + col.fav_sentences + col.fav_vocabs
  const nbTotal = col.notebook_vocabs + col.notebook_sentences
  const streakDays = stats?.streak_days || 0
  const studiedToday = Boolean(stats?.studied_today)

  if (loading && !stats) return <section className="rs-page"><div className="rs-loading">加载学习统计中…</div></section>

  const kpis = [
    { cls: 'is-flame', icon: 'flame', label: '连续学习', num: streakDays, unit: '天', sub: studiedToday ? '今日已延续记录' : '今日尚未打卡' },
    { cls: 'is-crimson', icon: 'heart', label: '累计收藏', num: favTotal, unit: '项', sub: '视频 ' + col.fav_videos + ' · 句 ' + col.fav_sentences + ' · 词 ' + col.fav_vocabs },
    { cls: 'is-amber', icon: 'bookOpen', label: '复习本词句', num: nbTotal, unit: '条', sub: col.notebook_count + ' 个本子 · 待复习 ' + rev.due_count },
    { cls: 'is-green', icon: 'barChart', label: '间隔复习', num: rev.total_reviews, unit: '次', sub: '已掌握 ' + rev.mastered_count + ' 条' },
  ]

  return (
    <section className="rs-page">
      <Link to="/settings" className="rs-back"><Icon name="arrowLeft" size={16} /><span>返回设置</span></Link>
      {offlineError && (
        <div className="offline-page-banner" role="status">
          <span>当前处于离线模式，学习统计需联网同步查看</span>
          {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
        </div>
      )}
      <header className="rs-header">
        <div><h1>学习统计</h1><p>汇总课程精听进度、词句收藏与间隔复习数据</p></div>
        <div className="rs-range-tabs" role="tablist" aria-label="统计周期">
          {[7, 14].map((d) => <button key={d} type="button" role="tab" aria-selected={rangeDays === d} className={'rs-range-btn' + (rangeDays === d ? ' active' : '')} onClick={() => setRangeDays(d)}>近 {d} 天</button>)}
        </div>
      </header>

      <div className="rs-hero">
        <div className="rs-hero-top">
          <div className="rs-ring-wrap" aria-label={'课程完成度 ' + pctLabel}>
            <svg viewBox="0 0 80 80" className="rs-ring-svg">
              <circle cx="40" cy="40" r="34" className="rs-ring-bg" />
              <circle cx="40" cy="40" r="34" className="rs-ring-fill" strokeDasharray={circ} strokeDashoffset={offset} />
            </svg>
            <span className="rs-ring-val">{pctLabel}</span>
          </div>
          <div className="rs-hero-copy">
            <div className="rs-hero-title-row">
              <strong>已完成 {courses.completed} / {courses.total} 期课程</strong>
              {studiedToday && <span className="rs-today-badge"><Icon name="check" size={12} /> 今日已学习</span>}
            </div>
            <p>进行中 {courses.in_progress} 期 · 累计接触 {courses.touched} 期 · 近 {rangeDays} 天共产生 {periodTotal} 次学习记录</p>
          </div>
        </div>
        <div className="rs-kpi-grid">{kpis.map((k) => (
          <div key={k.label} className="rs-kpi-card">
            <div className="rs-kpi-head"><span className={'rs-kpi-icon ' + k.cls}><Icon name={k.icon} size={16} /></span><span className="rs-kpi-label">{k.label}</span></div>
            <div className="rs-kpi-num">{k.num}<span>{k.unit}</span></div>
            <div className="rs-kpi-sub">{k.sub}</div>
          </div>
        ))}</div>
      </div>

      <div className="rs-card">
        <div className="rs-card-head">
          <h2>近 {rangeDays} 天学习活跃度</h2>
          <div className="rs-legend"><span><i className="dot is-video" />精听</span><span><i className="dot is-saved" />收藏</span><span><i className="dot is-review" />复习</span></div>
        </div>
        {periodTotal > 0 ? (
          <div className={'rs-bars' + (rangeDays > 7 ? ' is-dense' : '')}>{chartDays.map((d, idx) => {
            const barPct = d.total > 0 ? Math.max((d.total / maxDaily) * 100, 14) : 4
            return (
              <div key={d.date} className="rs-bar-col">
                <div className="rs-bar-track">
                  {d.total > 0 && <span className="rs-bar-count has-val">{d.total}</span>}
                  <div className={'rs-bar-stack' + (d.total === 0 ? ' is-empty' : '')} style={{ height: barPct + '%' }} title={d.date + '：精听 ' + d.videos + ' · 收藏 ' + d.saved + ' · 复习 ' + d.reviews}>
                    {d.reviews > 0 && <span className="seg is-review" style={{ height: (d.reviews / d.total) * 100 + '%' }} />}
                    {d.saved > 0 && <span className="seg is-saved" style={{ height: (d.saved / d.total) * 100 + '%' }} />}
                    {d.videos > 0 && <span className="seg is-video" style={{ height: (d.videos / d.total) * 100 + '%' }} />}
                  </div>
                </div>
                <span className="rs-bar-label">{formatDayLabel(d.date, chartDays.length - 1 - idx, rangeDays)}</span>
              </div>
            )
          })}</div>
        ) : (
          <div className="rs-empty-box">
            <p>近 {rangeDays} 天暂无学习活动</p>
            <span>观看精听视频、收藏句子词汇或在复习本打卡后，这里会实时更新你的学习曲线。</span>
            <div className="rs-empty-actions"><Link to="/" className="rs-btn-primary">去精听课程</Link><Link to="/notebooks" className="rs-btn-ghost">前往复习本</Link></div>
          </div>
        )}
      </div>

      <div className="rs-split-grid">
        <div className="rs-card">
          <div className="rs-card-head"><h2>最近学习课程</h2><Link to="/" className="rs-card-link">全部课程 <Icon name="chevronRight" size={14} /></Link></div>
          {recentEpisodes.length > 0 ? (
            <div className="rs-ep-list">{recentEpisodes.map((ep) => (
              <Link key={ep.video_id + '-' + ep.episode} to={'/episode/' + ep.episode + (ep.last_sentence > 0 ? '?type=sentence&index=' + ep.last_sentence : '')} state={{ fromLabel: '返回统计', fromPath: '/review-stats' }} className="rs-ep-row">
                <span className="rs-ep-num">EP {ep.episode}</span>
                <div className="rs-ep-info"><b>{ep.title}</b><span>{formatShortTime(ep.updated_at)}</span></div>
                <span className={'rs-ep-status' + (ep.completed ? ' is-done' : '')}>{ep.completed ? '已完成' : '第 ' + (ep.last_sentence || 1) + ' 句'}</span>
              </Link>
            ))}</div>
          ) : <p className="rs-mini-empty">还没有播放记录，从首页挑一集短视频开始精听吧。</p>}
        </div>
        <div className="rs-card">
          <div className="rs-card-head"><h2>词句积累与复习</h2><Link to="/notebooks" className="rs-card-link">去复习 <Icon name="chevronRight" size={14} /></Link></div>
          <div className="rs-dist-list">
            <Link to="/favorites" className="rs-dist-row"><span>收藏视频</span><b>{col.fav_videos} 期</b></Link>
            <Link to="/favorites?tab=sentences" className="rs-dist-row"><span>收藏句子</span><b>{col.fav_sentences} 句</b></Link>
            <Link to="/favorites?tab=vocab" className="rs-dist-row"><span>收藏词汇</span><b>{col.fav_vocabs} 词</b></Link>
            <Link to="/notebooks" className="rs-dist-row"><span>复习本句子 / 词汇</span><b>{col.notebook_sentences} 句 · {col.notebook_vocabs} 词</b></Link>
            <div className="rs-dist-row is-static"><span>复习状态</span><b><em className="rs-num-accent">{rev.due_count}</em> 待复习 ·<em className="rs-num-green"> {rev.mastered_count}</em> 已掌握</b></div>
          </div>
        </div>
      </div>

      <div className="rs-card rs-log-card">
        <div className="rs-card-head"><h2>每日明细</h2><span className="rs-card-meta">按本地日期汇总</span></div>
        <div className="rs-log-list">{daily.map((d, idx) => (
          <div key={d.date} className={'rs-log-row' + (d.total === 0 ? ' is-idle' : '')}>
            <div className="rs-log-date"><b>{formatDayLabel(d.date, idx, 7)}</b><span>{d.date}</span></div>
            {d.total > 0 ? <div className="rs-log-tags">{d.videos > 0 && <span className="rs-tag is-video">精听 {d.videos}</span>}{d.saved > 0 && <span className="rs-tag is-saved">收藏 {d.saved}</span>}{d.reviews > 0 && <span className="rs-tag is-review">复习 {d.reviews}</span>}</div> : <span className="rs-log-idle">无记录</span>}
          </div>
        ))}</div>
      </div>
    </section>
  )
}
