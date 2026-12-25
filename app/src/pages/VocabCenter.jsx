import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { playWordAudio, unwrap } from '../lib/media-utils.js'
import { isDeviceOffline, supportsOfflineCache } from '../lib/native.js'
import { Icon } from '../components/Icons.jsx'
import VocabSession from '../components/VocabSession.jsx'
import ContextClipsModal from '../components/ContextClipsModal.jsx'
import './VocabCenter.css'

const DECK_KEY = 'echoclip_active_vocab_deck'
const GOAL_KEY = 'echoclip_vocab_daily_goal'
const ORDER_KEY = 'echoclip_vocab_order'
const GOALS = [10, 15, 20, 30]
const ORDERS = [
  { id: 'freq', label: '高频优先' },
  { id: 'random', label: '随机乱序' },
  { id: 'episode', label: '按课程' },
]

export default function VocabCenter() {
  const audioRef = useRef(null)
  const [summary, setSummary] = useState(null)
  const [decks, setDecks] = useState([])
  const [activeDeckId, setActiveDeckId] = useState(() => {
    try { return localStorage.getItem(DECK_KEY) || 'recurring' } catch { return 'recurring' }
  })
  const [dailyGoal, setDailyGoal] = useState(() => {
    try {
      const n = Number(localStorage.getItem(GOAL_KEY))
      return GOALS.includes(n) ? n : 15
    } catch { return 15 }
  })
  const [orderMode, setOrderMode] = useState(() => {
    try {
      const o = localStorage.getItem(ORDER_KEY)
      return ORDERS.some((x) => x.id === o) ? o : 'freq'
    } catch { return 'freq' }
  })
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(() => isDeviceOffline())
  const [sessionState, setSessionState] = useState(null) // { deckTitle, items }
  const [starting, setStarting] = useState(false)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [browseFilter, setBrowseFilter] = useState('all')
  const [browseQuery, setBrowseQuery] = useState('')
  const [browsePage, setBrowsePage] = useState(1)
  const [browseData, setBrowseData] = useState({ total: 0, items: [] })
  const [browseLoading, setBrowseLoading] = useState(false)
  const [clipsTerm, setClipsTerm] = useState('')

  const loadDecks = useCallback(async () => {
    try {
      const data = unwrap(await api.getVocabDecks(), {})
      setOfflineError(false)
      setSummary(data.summary || null)
      setDecks(Array.isArray(data.decks) ? data.decks : [])
    } catch (err) {
      if (err?.offline || isDeviceOffline()) setOfflineError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadDecks() }, [loadDecks])

  const loadWords = useCallback(async (deckId, filter, q, page) => {
    setBrowseLoading(true)
    try {
      const data = unwrap(await api.getVocabDeckWords(deckId, { filter, q, page, pageSize: 20 }), {})
      setBrowseData({ total: Number(data.total || 0), items: Array.isArray(data.items) ? data.items : [] })
    } catch {
      setBrowseData({ total: 0, items: [] })
    } finally {
      setBrowseLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!browseOpen) return
    const timer = window.setTimeout(() => {
      loadWords(activeDeckId, browseFilter, browseQuery.trim(), browsePage)
    }, browseQuery ? 220 : 0)
    return () => window.clearTimeout(timer)
  }, [browseOpen, activeDeckId, browseFilter, browseQuery, browsePage, loadWords])

  const selectDeck = (id) => {
    setActiveDeckId(id)
    setBrowsePage(1)
    try { localStorage.setItem(DECK_KEY, id) } catch {}
  }

  const updateGoal = (g) => {
    setDailyGoal(g)
    try { localStorage.setItem(GOAL_KEY, String(g)) } catch {}
  }

  const updateOrder = (o) => {
    setOrderMode(o)
    try { localStorage.setItem(ORDER_KEY, o) } catch {}
  }

  const activeDeck = decks.find((d) => d.id === activeDeckId) || decks[0] || null

  const startSession = async (deck = activeDeck) => {
    if (!deck || starting) return
    setStarting(true)
    try {
      const data = unwrap(await api.getVocabSession(deck.id, { newLimit: dailyGoal, reviewLimit: 20, order: orderMode }), {})
      const items = Array.isArray(data.items) ? data.items : []
      if (!items.length) {
        window.alert(deck.id === 'learned' ? '暂无已学课程词条，先去学习几集课程吧' : '该词书当前暂无待背新词或到期复习词')
        return
      }
      setSessionState({ deckId: deck.id, deckTitle: deck.title, items })
    } catch (err) {
      window.alert(err?.message || '生成背词计划失败，请稍后重试')
    } finally {
      setStarting(false)
    }
  }

  if (sessionState) {
    return (
      <section className="vc-page">
        <VocabSession
          key={sessionState.deckId + '-' + sessionState.items.length}
          deckTitle={sessionState.deckTitle}
          initialItems={sessionState.items}
          onExit={() => { setSessionState(null); loadDecks() }}
          onRestart={() => {
            const target = decks.find((d) => d.id === sessionState.deckId) || activeDeck
            setSessionState(null)
            if (target) startSession(target)
          }}
        />
      </section>
    )
  }

  const totalPages = Math.max(1, Math.ceil(browseData.total / 20))

  return (
    <section className="vc-page">
      <nav className="vc-subnav" aria-label="背词与语料快捷入口">
        <span className="vc-subnav-link active"><Icon name="graduationCap" size={15} /><span>词书背词</span></span>
        <Link to="/notebooks" className="vc-subnav-link"><Icon name="bookOpen" size={15} /><span>我的复习本</span></Link>
        <Link to="/favorites" className="vc-subnav-link"><Icon name="heart" size={15} /><span>收藏语料</span></Link>
      </nav>

      {offlineError && (
        <div className="offline-page-banner" role="status">
          <span>当前处于离线模式，词书背词需联网同步进度</span>
          {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
        </div>
      )}

      <header className="vc-hero">
        <div className="vc-hero-left">
          <div className="vc-hero-eyebrow"><Icon name="graduationCap" size={14} /><span>原声视频语境背词</span></div>
          <h1>{activeDeck ? activeDeck.title : '全库精编词书'}</h1>
          <div className="vc-hero-stats">
            <span className="vc-hero-stat accent"><strong>{summary?.today_reviewed ?? 0}</strong><span>今日已练</span></span>
            <span className="vc-hero-stat"><strong>{summary?.total_mastered ?? 0}</strong><span>已掌握 / {(summary?.total_words ?? 0).toLocaleString()}</span></span>
            <span className="vc-hero-stat"><strong>{(summary?.total_phrases ?? 0).toLocaleString()}</strong><span>地道短语库</span></span>
          </div>
        </div>
        <div className="vc-hero-right">
          <div className="vc-goal-row">
            <span>出词顺序</span>
            <div className="vc-goal-seg">{ORDERS.map((o) => (
              <button key={o.id} type="button" className={orderMode === o.id ? 'active' : ''} onClick={() => updateOrder(o.id)}>{o.label}</button>
            ))}</div>
          </div>
          <div className="vc-goal-row">
            <span>每组新词</span>
            <div className="vc-goal-seg">{GOALS.map((g) => (
              <button key={g} type="button" className={dailyGoal === g ? 'active' : ''} onClick={() => updateGoal(g)}>{g}</button>
            ))}</div>
          </div>
          <button type="button" className="vc-start-btn" disabled={loading || starting || !activeDeck} onClick={() => startSession(activeDeck)}>
            <Icon name="play" size={15} />
            <span>{starting ? '生成计划中…' : activeDeck?.due > 0 ? `开始背词（含 ${activeDeck.due} 待复习）` : '开始今日背词'}</span>
          </button>
        </div>
      </header>

      <div className="vc-sec-head">
        <h2>选择内置词书</h2>
        <span>每张背词卡均可一键观看多集母语者原声视频切片</span>
      </div>

      <div className="vc-deck-grid">
        {decks.map((d) => {
          const pct = d.total > 0 ? Math.min(100, Math.round((d.mastered / d.total) * 100)) : 0
          const isActive = activeDeck?.id === d.id
          return (
            <div key={d.id} role="button" tabIndex={0} className={`vc-deck-card${isActive ? ' active' : ''}`} onClick={() => selectDeck(d.id)} onKeyDown={(e) => { if (e.key === 'Enter') selectDeck(d.id) }}>
              <div className="vc-deck-top">
                <span className="vc-deck-tag">{d.tag}</span>
                {d.due > 0 && <span className="vc-deck-due">{d.due} 待复习</span>}
              </div>
              <h3>{d.title}</h3>
              <p>{d.subtitle}</p>
              <div className="vc-deck-bar-wrap">
                <div className="vc-deck-bar"><div className="vc-deck-bar-fill" style={{ width: `${pct}%` }} /></div>
                <div className="vc-deck-foot">
                  <span>已掌握 {d.mastered} / {d.total.toLocaleString()}</span>
                  <button type="button" className="vc-browse-btn" onClick={(e) => { e.stopPropagation(); selectDeck(d.id); setBrowseOpen(true) }}>词表</button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {browseOpen && activeDeck && (
        <section className="vc-words-panel">
          <div className="vc-words-bar">
            <div className="vc-words-filters">
              {[['all', '全部'], ['unseen', '未学'], ['learning', '学习中'], ['mastered', '已掌握']].map(([id, lbl]) => (
                <button key={id} type="button" className={`vc-filter-btn${browseFilter === id ? ' active' : ''}`} onClick={() => { setBrowseFilter(id); setBrowsePage(1) }}>{lbl}</button>
              ))}
            </div>
            <input type="search" className="vc-word-search" value={browseQuery} onChange={(e) => { setBrowseQuery(e.target.value); setBrowsePage(1) }} placeholder={`在「${activeDeck.title}」中搜词…`} />
          </div>
          {browseLoading ? (
            <div className="vc-loading">加载词表中…</div>
          ) : browseData.items.length === 0 ? (
            <div className="vc-loading">当前筛选下暂无词条</div>
          ) : (
            <div className="vc-word-list">
              {browseData.items.map((w) => (
                <div className="vc-word-row" key={w.word}>
                  <div className="vc-word-main">
                    <div className="vc-word-line">
                      <strong>{w.word}</strong>
                      <small>{w.type}</small>
                      <small>{w.episode_count} 集</small>
                      {w.familiarity_level >= 3 && <small className="vc-lv-tag">已掌握</small>}
                    </div>
                    <span className="vc-word-meaning">{w.meaning}</span>
                  </div>
                  <div className="vc-word-actions">
                    <button type="button" className="vc-row-btn" onClick={() => playWordAudio(w.word, audioRef, 'us')}><Icon name="volume2" size={13} /><span>发音</span></button>
                    <button type="button" className="vc-row-btn" onClick={() => setClipsTerm(w.word)}><Icon name="film" size={13} /><span>原声切片</span></button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {browseData.total > 20 && (
            <div className="vc-pager">
              <button type="button" className="vc-row-btn" disabled={browsePage <= 1} onClick={() => setBrowsePage((p) => p - 1)}>上一页</button>
              <span>第 {browsePage} / {totalPages} 页（共 {browseData.total.toLocaleString()} 词）</span>
              <button type="button" className="vc-row-btn" disabled={browsePage >= totalPages} onClick={() => setBrowsePage((p) => p + 1)}>下一页</button>
            </div>
          )}
        </section>
      )}

      <ContextClipsModal open={Boolean(clipsTerm)} term={clipsTerm} onClose={() => setClipsTerm('')} />
    </section>
  )
}
