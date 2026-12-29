import { API_BASE, AUTH_TOKEN_KEY, AUTH_USER_KEY } from '../config/app-contract.js'
import { isDeviceOffline } from '../lib/native.js'

const GET_CACHE = new Map()
const IN_FLIGHT = new Map()
const DICT_CACHE = new Map()
const DICT_AUDIO_CACHE = new Map()
const CACHE_TTL = 30_000
const STATIC_TTL = 300_000
const OFFLINE_COOLDOWN_MS = 20_000
let offlineCooldownUntil = 0

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { offlineCooldownUntil = 0 })
}

export function resetOfflineCooldown() {
  offlineCooldownUntil = 0
}

export function isSoftOffline() {
  return isDeviceOffline() || Date.now() < offlineCooldownUntil
}

export function clearApiCache(prefix = '') {
  if (!prefix) {
    GET_CACHE.clear()
    for (const url of DICT_AUDIO_CACHE.values()) URL.revokeObjectURL(url)
    DICT_AUDIO_CACHE.clear()
    return
  }
  for (const k of GET_CACHE.keys()) if (k.startsWith(prefix)) GET_CACHE.delete(k)
}

const authHeaders = () => {
  const t = localStorage.getItem(AUTH_TOKEN_KEY)
  return t ? { Authorization: 'Bearer ' + t } : {}
}

async function request(path, options = {}, { cacheTtl = 0, invalidate, timeoutMs = 8000 } = {}) {
  const method = (options.method || 'GET').toUpperCase()
  const isGet = method === 'GET'
  const now = Date.now()
  if (isGet && cacheTtl > 0) {
    const hit = GET_CACHE.get(path)
    if (hit && hit.exp > now) return hit.data
    if (IN_FLIGHT.has(path)) return IN_FLIGHT.get(path)
  }

  const run = (async () => {
    if (isSoftOffline()) {
      throw Object.assign(new Error('当前处于离线状态'), { offline: true })
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null
    let res
    try {
      res = await fetch(API_BASE + path, {
        ...options,
        signal: options.signal || controller?.signal,
        headers: { ...authHeaders(), ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
      })
      offlineCooldownUntil = 0
    } catch (err) {
      offlineCooldownUntil = Date.now() + OFFLINE_COOLDOWN_MS
      if (err?.name === 'AbortError') throw Object.assign(new Error('网络请求超时，请检查网络连接'), { offline: true })
      throw Object.assign(new Error('网络连接失败，请检查网络状态'), { offline: true })
    } finally {
      if (timer !== null) window.clearTimeout(timer)
    }
    const data = await res.json().catch(() => null)
    if (res.status === 401) {
      clearApiCache()
      localStorage.removeItem(AUTH_TOKEN_KEY)
      localStorage.removeItem(AUTH_USER_KEY)
      window.dispatchEvent(new Event('auth-expired'))
    }
    if (!res.ok) throw new Error(data?.message || data?.error || '请求失败（' + res.status + '）')
    if (data?.success === false) throw new Error(data.message || '请求失败')
    if (isGet && cacheTtl > 0) {
      if (GET_CACHE.size > 120) GET_CACHE.clear()
      GET_CACHE.set(path, { data, exp: Date.now() + cacheTtl })
    } else if (invalidate) {
      for (const p of Array.isArray(invalidate) ? invalidate : [invalidate]) clearApiCache(p)
    }
    return data
  })()

  if (isGet && cacheTtl > 0) {
    IN_FLIGHT.set(path, run)
    try { return await run } finally { IN_FLIGHT.delete(path) }
  }
  return run
}

const json = (method, body) => ({ method, body: JSON.stringify(body) })
const qs = (obj) => new URLSearchParams(obj).toString()

const api = {
  clearCache: clearApiCache,
  getVideos: (filters = {}, reqOpts = {}) => {
    const p = { ...filters }
    if (p.difficulty && !p.level) p.level = p.difficulty
    delete p.difficulty
    for (const k of ['category', 'accent', 'gender']) if (!p[k] || p[k] === '全部') delete p[k]
    for (const k of Object.keys(p)) if (p[k] === undefined || p[k] === null || p[k] === '') delete p[k]
    const q = qs(p)
    return request('/api/videos' + (q ? '?' + q : ''), {}, { cacheTtl: STATIC_TTL, ...reqOpts })
  },
  getVideoById: (id) => request('/api/videos/' + id, {}, { cacheTtl: STATIC_TTL }),
  getVideoByEpisode: (ep) => request('/api/videos/episode/' + ep, {}, { cacheTtl: STATIC_TTL }),
  search: (q, page = 1, page_size = 20) => request('/api/search?' + qs({ q, page, page_size }), {}, { cacheTtl: CACHE_TTL }),
  searchClips: (q, { accent = '', preferOther = '', pin = '', limit = 40 } = {}) => {
    const p = { q, limit }
    if (accent && accent !== '全部') p.accent = accent
    if (preferOther) p.prefer_other = preferOther
    if (pin) p.pin = pin
    return request('/api/search/clips?' + qs(p), {}, { cacheTtl: STATIC_TTL })
  },
  getClip: (episode, index) => request('/api/search/clip?' + qs({ episode, index }), {}, { cacheTtl: STATIC_TTL }),
  getVocabOccurrences: (word, exclude_video_id = '') => request('/api/vocab/occurrences?' + qs({ word, exclude_video_id }), {}, { cacheTtl: STATIC_TTL }),
  getHotExpressions: (limit = 48) => request('/api/vocab/hot-expressions?' + qs({ limit }), {}, { cacheTtl: STATIC_TTL }),
  getVocabDecks: () => request('/api/vocab/decks', {}, { cacheTtl: CACHE_TTL }),
  getVocabDeckWords: (deckId, params = {}) => request('/api/vocab/decks/' + encodeURIComponent(deckId) + '/words?' + qs(params), {}, { cacheTtl: CACHE_TTL }),
  getVocabSession: (deckId, { newLimit = 15, reviewLimit = 20, order = 'freq' } = {}) => request('/api/vocab/decks/' + encodeURIComponent(deckId) + '/session?' + qs({ newLimit, reviewLimit, order })),
  submitVocabReview: (payload) => request('/api/vocab/review', json('POST', payload), { invalidate: ['/api/vocab/decks', '/api/user/review-states', '/api/user/stats', '/api/user/notebooks'] }),
  getNotes: (vid) => request('/api/notes/' + vid, {}, { cacheTtl: CACHE_TTL }),
  saveNote: (video_id, subtitle_index, content) => request('/api/notes', json('POST', { video_id, subtitle_index, content }), { invalidate: ['/api/notes/', '/api/user/stats'] }),
  deleteNote: (vid, idx) => request('/api/notes/' + vid + '/' + idx, { method: 'DELETE' }, { invalidate: ['/api/notes/', '/api/user/stats'] }),
  lookupWord: async (term, { videoId, subtitleIndex } = {}) => {
    const key = String(term || '').trim().toLowerCase() + '|' + (videoId ?? '')
    const hit = DICT_CACHE.get(key)
    if (hit) return hit
    const res = await request('/api/dict/lookup', json('POST', {
      term, word: term,
      ...(videoId !== undefined ? { videoId } : {}),
      ...(subtitleIndex !== undefined && subtitleIndex !== null ? { subtitleIndex } : {}),
    }))
    if (DICT_CACHE.size > 300) DICT_CACHE.clear()
    DICT_CACHE.set(key, res)
    return res
  },
  lookupWords: (words, detail = false) => request('/api/dict/words', json('POST', { words, detail })),
  getDictAudioUrl: (word, accent = 'us') => API_BASE + '/api/dict/audio?word=' + encodeURIComponent(word) + '&accent=' + encodeURIComponent(accent),
  fetchDictAudioBlobUrl: async (word, accent = 'us') => {
    const key = String(word || '').trim().toLowerCase() + '|' + (accent === 'uk' ? 'uk' : 'us')
    const hit = DICT_AUDIO_CACHE.get(key)
    if (hit) return hit
    if (isSoftOffline()) throw Object.assign(new Error('当前处于离线状态'), { offline: true })
    const res = await fetch(api.getDictAudioUrl(word, accent), { headers: authHeaders() })
    if (res.status === 401) {
      clearApiCache()
      localStorage.removeItem(AUTH_TOKEN_KEY)
      localStorage.removeItem(AUTH_USER_KEY)
      window.dispatchEvent(new Event('auth-expired'))
      throw new Error('登录状态已失效')
    }
    if (!res.ok) throw new Error('音频获取失败（' + res.status + '）')
    const url = URL.createObjectURL(await res.blob())
    if (DICT_AUDIO_CACHE.size >= 80) {
      const oldest = DICT_AUDIO_CACHE.keys().next().value
      URL.revokeObjectURL(DICT_AUDIO_CACHE.get(oldest))
      DICT_AUDIO_CACHE.delete(oldest)
    }
    DICT_AUDIO_CACHE.set(key, url)
    return url
  },
  login: (phone, password, deviceId, deviceName) => request('/api/auth/login', json('POST', { phone, password, deviceId, deviceName }), { invalidate: '/api/user/' }),
  register: ({ code, phone, password, nickname, deviceId, deviceName }) => request('/api/auth/register', json('POST', { code, phone, password, nickname, deviceId, deviceName }), { invalidate: '/api/user/' }),
  getActivationInfo: (code) => request('/api/activate/' + encodeURIComponent(code)),
  activateAccount: (code, payload) => request('/api/activate/' + encodeURIComponent(code), json('POST', payload)),
  verifyResetCode: (code) => request('/api/auth/verify-reset-code', json('POST', { code })),
  resetPasswordByCode: (code, newPassword) => request('/api/auth/reset-password', json('POST', { code, newPassword })),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  getMe: () => request('/api/auth/me', {}, { cacheTtl: CACHE_TTL }),
  changePassword: (oldPassword, newPassword) => request('/api/auth/change-password', json('POST', { oldPassword, newPassword })),
  getProgress: () => request('/api/user/progress', {}, { cacheTtl: CACHE_TTL }),
  saveProgress: (payload) => request('/api/user/progress', json('POST', payload), { invalidate: ['/api/user/progress', '/api/user/recent-learning', '/api/user/stats'] }),
  deleteProgress: (id) => request('/api/user/progress/' + id, { method: 'DELETE' }, { invalidate: ['/api/user/progress', '/api/user/recent-learning', '/api/user/stats'] }),
  getRecentLearning: () => request('/api/user/recent-learning', {}, { cacheTtl: CACHE_TTL }),
  getFavorites: () => request('/api/user/favorites', {}, { cacheTtl: CACHE_TTL }),
  addFavorite: (video_id, item_type = 'video', item_id = video_id) => request('/api/user/favorites', json('POST', { video_id, item_type, item_id }), { invalidate: ['/api/user/favorites', '/api/user/stats'] }),
  removeFavorite: (id) => request('/api/user/favorites/' + id, { method: 'DELETE' }, { invalidate: ['/api/user/favorites', '/api/user/stats'] }),
  getNotebooks: () => request('/api/user/notebooks', {}, { cacheTtl: CACHE_TTL }),
  createNotebook: (name, color) => request('/api/user/notebooks', json('POST', { name, ...(color ? { color } : {}) }), { invalidate: ['/api/user/notebooks', '/api/user/stats'] }),
  updateNotebook: (id, data) => request('/api/user/notebooks/' + id, json('PUT', data), { invalidate: '/api/user/notebooks' }),
  deleteNotebook: (id) => request('/api/user/notebooks/' + id, { method: 'DELETE' }, { invalidate: ['/api/user/notebooks', '/api/user/stats'] }),
  getNotebookItems: (id) => request('/api/user/notebooks/' + id + '/items', {}, { cacheTtl: CACHE_TTL }),
  addNotebookItem: (nbId, item_type, item_id, video_id) => request('/api/user/notebooks/' + nbId + '/items', json('POST', { item_type, item_id, video_id }), { invalidate: ['/api/user/notebooks', '/api/user/stats'] }),
  removeNotebookItem: (nbId, _type, itemId) => request('/api/user/notebooks/' + nbId + '/items/' + itemId, { method: 'DELETE' }, { invalidate: ['/api/user/notebooks', '/api/user/stats'] }),
  getAllReviewStates: () => request('/api/user/review-states', {}, { cacheTtl: CACHE_TTL }),
  updateReviewState: (payload) => request('/api/user/review-states', json('POST', payload), { invalidate: ['/api/user/review-states', '/api/user/notebooks', '/api/user/stats', '/api/user/review-logs'] }),
  getReviewLogs: (days = 7) => request('/api/user/review-logs?days=' + days, {}, { cacheTtl: CACHE_TTL }),
  getStats: (days = 7) => request('/api/user/stats?days=' + days, {}, { cacheTtl: CACHE_TTL }),
  getDevices: () => request('/api/user/devices'),
  removeDevice: (id) => request('/api/user/devices/' + id, { method: 'DELETE' }),
  updateProfile: (payload) => request('/api/user/profile', json('PUT', payload), { invalidate: '/api/auth/me' }),
  updateEmail: (email) => request('/api/user/email', json('PUT', { email }), { invalidate: '/api/auth/me' }),
  submitFeedback: (payload) => request('/api/user/feedback', json('POST', payload)),
  getAdminOverview: () => request('/api/admin/overview'),
  getAdminUsers: (q = '') => request('/api/admin/users' + (q ? '?' + qs({ q }) : '')),
  setAdminUserStatus: (id, active) => request('/api/admin/users/' + id + '/status', json('PATCH', { active })),
  kickAdminUserDevices: (id) => request('/api/admin/users/' + id + '/kick-devices', json('POST', {})),
  createAdminUserResetCode: (id, ttlMinutes = 30) => request('/api/admin/users/' + id + '/reset-code', json('POST', { ttlMinutes })),
  getAdminInvites: (params = {}) => request('/api/admin/invites?' + qs(params)),
  voidAdminInvite: (code) => request('/api/admin/void-link', json('POST', { code })),
  getAdminAuditLogs: (params = {}) => request('/api/admin/audit-logs?' + qs(params)),
  pruneAdminAuditLogs: (days) => request('/api/admin/audit-logs/prune', json('POST', { days })),
  getAdminRateLimit: () => request('/api/admin/rate-limit'),
  updateAdminRateLimit: (payload) => request('/api/admin/rate-limit', json('PUT', payload)),
  resetAdminRateLimit: () => request('/api/admin/rate-limit/reset', json('POST', {})),
  getSiteNotice: () => request('/api/site-notice', {}, { cacheTtl: CACHE_TTL }),
  updateAdminSiteConfig: (payload) => request('/api/admin/site-config', json('PUT', payload), { invalidate: '/api/site-notice' }),
  setAdminMediaSource: (mode) => request('/api/admin/media-source', json('PUT', { mode })),
  generateAdminCodes: (count) => request('/api/admin/generate-codes', json('POST', { count })),
}

export default api
