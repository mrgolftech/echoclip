import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { playWordAudio, unwrap } from '../lib/media-utils.js'
import { isDeviceOffline } from '../lib/native.js'
import { Icon } from '../components/Icons.jsx'
import OfflineBanner from '../components/OfflineBanner.jsx'
import './VocabCenter.css'

const VocabSession = lazy(() => import('../components/VocabSession.jsx'))
const ContextClipsModal = lazy(() => import('../components/ContextClipsModal.jsx'))

const DECK_KEY = 'echoclip_active_vocab_deck'
const GOAL_KEY = 'echoclip_vocab_daily_goal'
const ORDER_KEY = 'echoclip_vocab_order'
const SESSION_KEY = 'echoclip_active_vocab_session'
const GOALS = [10, 15, 20, 30]
const ORDERS = [
  { id: 'freq', label: '高频优先' },
  { id: 'random', label: '随机乱序' },
  { id: 'episode', label: '按课程' },
]

function readSavedSession() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (!raw || !Array.isArray(raw.queue) || !raw.queue.length) return null
    if (Date.now() - Number(raw.savedAt || 0) > 6 * 3600 * 1000) return null
    return raw
  } catch { return null }
}

function writeSavedSession(data) {
  try {
    if (!data) sessionStorage.removeItem(SESSION_KEY)
    else sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...data, savedAt: Date.now() }))
  } catch {}
}

export default function VocabCenter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const detailDeckId = searchParams.get('deck') || ''
  const isSessionUrl = searchParams.get('session') === '1'
  const audioRef = useRef(null)
  const [summary, setSummary] = useState(null)
  const [decks, setDecks] = useState([])
  const [recentDeckId, setRecentDeckId] = useState(() => {
    try { return localStorage.getItem(DECK_KEY) || 'recurring' } catch { return 'recurring' }
  })
  const [dailyGoal, setDailyGoal] = useState(() => {
    try { const n = Number(localStorage.getItem(GOAL_KEY)); return GOALS.includes(n) ? n : 15 } catch { return 15 }
  })
  const [orderMode, setOrderMode] = useState(() => {
    try { const o = localStorage.getItem(ORDER_KEY); return ORDERS.some((x) => x.id === o) ? o : 'freq' } catch { return 'freq' }
  })
  const [loading, setLoading] = useState(true)
  const [offlineError, setOfflineError] = useState(() => isDeviceOffline())
  const [sessionState, setSessionState] = useState(() => (isSessionUrl ? readSavedSession() : null))
  const [startingDeckId, setStartingDeckId] = useState('')
  const [wordFilter, setWordFilter] = useState('all')
  const [wordQuery, setWordQuery] = useState('')
  const [wordPage, setWordPage] = useState(1)
  const [wordData, setWordData] = useState({ total: 0, items: [] })
  const [wordLoading, setWordLoading] = useState(false)
  const [clipsTerm, setClipsTerm] = useState('')

  const loadDecks = useCallback(async () => {
    try {
      const data = unwrap(await api.getVocabDecks(), {})
      setOfflineError(false)
      setSummary(data.summary || null)
      setDecks(Array.isArray(data.decks) ? data.decks : [])
    } catch (err) {
      if (err?.offline || isDeviceOffline()) setOfflineError(true)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { loadDecks() }, [loadDecks])

  const loadWords = useCallback(async (deckId, filter, q, page) => {
    setWordLoading(true)
    try {
      const data = unwrap(await api.getVocabDeckWords(deckId, { filter, q, page, pageSize: 20 }), {})
      setWordData({ total: Number(data.total || 0), items: Array.isArray(data.items) ? data.items : [] })
    } catch {
      setWordData({ total: 0, items: [] })
    } finally { setWordLoading(false) }
  }, [])

  useEffect(() => {
    if (!detailDeckId) return
    const timer = window.setTimeout(() => {
      loadWords(detailDeckId, wordFilter, wordQuery.trim(), wordPage)
    }, wordQuery ? 220 : 0)
    return () => window.clearTimeout(timer)
  }, [detailDeckId, wordFilter, wordQuery, wordPage, loadWords])

  const rememberDeck = (id) => {
    setRecentDeckId(id)
    try { localStorage.setItem(DECK_KEY, id) } catch {}
  }

  const openDeckDetail = (id) => {
    rememberDeck(id)
    setWordFilter('all')
    setWordQuery('')
    setWordPage(1)
    setSearchParams({ deck: id })
  }

  const closeDeckDetail = () => setSearchParams({})
  const updateGoal = (g) => { setDailyGoal(g); try { localStorage.setItem(GOAL_KEY, String(g)) } catch {} }
  const updateOrder = (o) => { setOrderMode(o); try { localStorage.setItem(ORDER_KEY, o) } catch {} }

  const recentDeck = decks.find((d) => d.id === recentDeckId) || decks[0] || null
  const detailDeck = detailDeckId ? (decks.find((d) => d.id === detailDeckId) || null) : null
  const totalDue = decks.reduce((s, d) => s + Number(d.due || 0), 0)

  useEffect(() => {
    if (isSessionUrl) {
      setSessionState((prev) => prev || readSavedSession())
    } else {
      setSessionState(null)
    }
  }, [isSessionUrl])

  const persistSessionProgress = useCallback((snap) => {
    writeSavedSession(snap)
  }, [])

  const startSession = async (deck) => {
    if (!deck || startingDeckId) return
    rememberDeck(deck.id)
    setStartingDeckId(deck.id)
    try {
      const data = unwrap(await api.getVocabSession(deck.id, { newLimit: dailyGoal, reviewLimit: 20, order: orderMode }), {})
      const items = Array.isArray(data.items) ? data.items : []
      if (!items.length) {
        window.alert(deck.id === 'learned' ? '暂无已学课程词条，先去学习几集课程吧' : '该词书当前暂无待背新词或到期复习词')
        return
      }
      const fresh = { deckId: deck.id, deckTitle: deck.title, queue: items, cursor: 0, revealed: false, pickedOpt: null, stats: { reviewed: 0, known: 0, forgotWords: [] } }
      writeSavedSession(fresh)
      setSessionState(fresh)
      const nextParams = detailDeckId ? { deck: detailDeckId, session: '1' } : { session: '1' }
      setSearchParams(nextParams)
    } catch (err) {
      window.alert(err?.message || '生成背词计划失败，请稍后重试')
    } finally { setStartingDeckId('') }
  }

  const exitSession = () => {
    writeSavedSession(null)
    setSessionState(null)
    setSearchParams(detailDeckId ? { deck: detailDeckId } : {}, { replace: true })
    loadDecks()
    if (detailDeckId) loadWords(detailDeckId, wordFilter, wordQuery.trim(), wordPage)
  }

  if (isSessionUrl && sessionState) {
    return (
      <section className="vc-page">
        <Suspense fallback={<div className="vc-loading">加载背词卡片中…</div>}>
          <VocabSession
            key={sessionState.deckId + '-' + (sessionState.queue?.length || 0) + '-' + (sessionState.savedAt || 0)}
            deckId={sessionState.deckId}
            deckTitle={sessionState.deckTitle}
            initialItems={sessionState.queue}
            initialProgress={sessionState}
            onProgressChange={persistSessionProgress}
            onExit={exitSession}
            onRestart={() => {
              const target = decks.find((d) => d.id === sessionState.deckId) || recentDeck
              writeSavedSession(null)
              setSessionState(null)
              if (target) startSession(target)
            }}
          />
        </Suspense>
      </section>
    )
  }

  if (detailDeckId) {
    const deck = detailDeck || { id: detailDeckId, title: '词书详情', subtitle: '', tag: '词书', total: 0, mastered: 0, learned: 0, due: 0 }
    const pct = deck.total > 0 ? Math.min(100, Math.round((deck.mastered / deck.total) * 100)) : 0
    const totalPages = Math.max(1, Math.ceil(wordData.total / 20))

    return (
      <section className="vc-page">
        <div className="vc-detail-bar">
          <button type="button" className="vc-back-btn" onClick={closeDeckDetail}><Icon name="arrowLeft" size={15} /><span>全部词书</span></button>
          <span className="vc-deck-tag">{deck.tag}</span>
        </div>

        <header className="vc-detail-hero">
          <div className="vc-detail-left">
            <h1>{deck.title}</h1>
            <p>{deck.subtitle}</p>
            <div className="vc-stats-row">
              <span className="vc-stat accent"><strong>{deck.mastered}</strong><span>已掌握 / {deck.total.toLocaleString()}</span></span>
              <span className="vc-stat"><strong>{Math.max(0, deck.learned - deck.mastered)}</strong><span>学习中</span></span>
              {deck.due > 0 && <span className="vc-stat accent"><strong>{deck.due}</strong><span>待复习</span></span>}
            </div>
            <div className="vc-deck-bar"><div className="vc-deck-bar-fill" style={{ width: `${pct}%` }} /></div>
          </div>

          <div className="vc-detail-right">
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
            <button type="button" className="vc-start-btn" disabled={Boolean(startingDeckId)} onClick={() => startSession(deck)}>
              <Icon name="play" size={15} />
              <span>{startingDeckId === deck.id ? '生成计划中…' : deck.due > 0 ? `开始背词（含 ${deck.due} 待复习）` : '开始背词'}</span>
            </button>
          </div>
        </header>

        <section className="vc-words-panel">
          <div className="vc-words-bar">
            <div className="vc-words-filters">
              {[['all', '全部'], ['unseen', '未学'], ['learning', '学习中'], ['mastered', '已掌握']].map(([id, lbl]) => (
                <button key={id} type="button" className={`vc-filter-btn${wordFilter === id ? ' active' : ''}`} onClick={() => { setWordFilter(id); setWordPage(1) }}>{lbl}</button>
              ))}
            </div>
            <input type="search" className="vc-word-search" value={wordQuery} onChange={(e) => { setWordQuery(e.target.value); setWordPage(1) }} placeholder={`搜索「${deck.title}」词条…`} />
          </div>
          {wordLoading ? (
            <div className="vc-loading">加载词表中…</div>
          ) : wordData.items.length === 0 ? (
            <div className="vc-loading">当前筛选下暂无词条</div>
          ) : (
            <div className="vc-word-list">
              {wordData.items.map((w) => (
                <div className="vc-word-row" key={w.word}>
                  <div className="vc-word-main">
                    <div className="vc-word-line">
                      <strong>{w.word}</strong>
                      <small>{w.type}</small>
                      <small>{Number(w.clip_episode_count) > 0 ? `${w.clip_episode_count} 集` : `词表 ${w.episode_count} 集`}</small>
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
          {wordData.total > 20 && (
            <div className="vc-pager">
              <button type="button" className="vc-row-btn" disabled={wordPage <= 1} onClick={() => setWordPage((p) => p - 1)}>上一页</button>
              <span>第 {wordPage} / {totalPages} 页（共 {wordData.total.toLocaleString()} 词）</span>
              <button type="button" className="vc-row-btn" disabled={wordPage >= totalPages} onClick={() => setWordPage((p) => p + 1)}>下一页</button>
            </div>
          )}
        </section>

        {clipsTerm && (
          <Suspense fallback={null}>
            <ContextClipsModal open term={clipsTerm} onClose={() => setClipsTerm('')} />
          </Suspense>
        )}
      </section>
    )
  }

  return (
    <section className="vc-page">
      <nav className="vc-subnav" aria-label="背词与语料快捷入口">
        <span className="vc-subnav-link active"><Icon name="graduationCap" size={15} /><span>词书背词</span></span>
        <Link to="/notebooks" className="vc-subnav-link"><Icon name="bookOpen" size={15} /><span>我的复习本</span></Link>
        <Link to="/favorites" className="vc-subnav-link"><Icon name="heart" size={15} /><span>收藏语料</span></Link>
      </nav>

      {offlineError && <OfflineBanner text="当前处于离线模式，词书背词需联网同步进度" />}

      <header className="vc-overview">
        <div className="vc-overview-left">
          <div className="vc-overview-title">
            <h1>背词计划</h1>
            <span className="vc-eyebrow"><Icon name="film" size={12} /><span>原声切片联动</span></span>
          </div>
          <div className="vc-stats-row">
            <span className="vc-stat accent"><strong>{summary?.today_reviewed ?? 0}</strong><span>今日已练</span></span>
            <span className="vc-stat"><strong>{summary?.total_mastered ?? 0}</strong><span>已掌握 / {(summary?.total_words ?? 0).toLocaleString()}</span></span>
            {totalDue > 0 && <span className="vc-stat accent"><strong>{totalDue}</strong><span>待复习</span></span>}
          </div>
        </div>
        {recentDeck && (
          <button type="button" className="vc-continue-btn" disabled={loading || Boolean(startingDeckId)} onClick={() => startSession(recentDeck)}>
            <Icon name="play" size={14} />
            <span>{startingDeckId === recentDeck.id ? '生成计划中…' : `继续背 · ${recentDeck.title}`}</span>
          </button>
        )}
      </header>

      <div className="vc-sec-head">
        <h2>全部内置词书</h2>
        <span>点击词书查看词表与计划，或直接点击每张卡片的「开始背词」</span>
      </div>

      <div className="vc-deck-grid">
        {decks.map((d) => {
          const pct = d.total > 0 ? Math.min(100, Math.round((d.mastered / d.total) * 100)) : 0
          const isRecent = recentDeck?.id === d.id
          return (
            <article key={d.id} role="button" tabIndex={0} className={`vc-deck-card${isRecent ? ' is-recent' : ''}`} onClick={() => openDeckDetail(d.id)} onKeyDown={(e) => { if (e.key === 'Enter') openDeckDetail(d.id) }}>
              <div className="vc-deck-top">
                <span className="vc-deck-tag">{d.tag}</span>
                {d.due > 0 && <span className="vc-deck-due">{d.due} 待复习</span>}
              </div>
              <h3>{d.title}</h3>
              <p>{d.subtitle}</p>
              <div className="vc-deck-progress">
                <div className="vc-deck-bar"><div className="vc-deck-bar-fill" style={{ width: `${pct}%` }} /></div>
                <div className="vc-deck-meta">
                  <span>已掌握 {d.mastered} / {d.total.toLocaleString()}</span>
                  <span>{pct}%</span>
                </div>
              </div>
              <div className="vc-deck-actions">
                <button type="button" className="vc-deck-detail-btn" onClick={(e) => { e.stopPropagation(); openDeckDetail(d.id) }}>
                  <span>词表与设置</span><Icon name="chevronRight" size={14} />
                </button>
                <button type="button" className="vc-deck-play-btn" disabled={Boolean(startingDeckId)} onClick={(e) => { e.stopPropagation(); startSession(d) }}>
                  <Icon name="play" size={13} />
                  <span>{startingDeckId === d.id ? '加载中…' : '开始背词'}</span>
                </button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
