export const DEMO_PASSWORD = 'demo2026'
export const DEMO_EPISODE = 147
const K = { auth: 'demo_authenticated', exp: 'demo_auth_expiry', fav: 'demo_favorites', nb: 'demo_notebooks', prog: 'demo_progress' }
const emit = () => window.dispatchEvent(new Event('demo-storage-changed'))
const readJson = (k, fb) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? fb } catch { return fb } }

export function isDemoAuthenticated() {
  const exp = Number(localStorage.getItem(K.exp))
  if (localStorage.getItem(K.auth) === 'true' && Number.isFinite(exp) && Date.now() < exp) return true
  localStorage.removeItem(K.auth); localStorage.removeItem(K.exp)
  return false
}
export function authenticateDemo(pwd) {
  if (pwd !== DEMO_PASSWORD) return false
  localStorage.setItem(K.auth, 'true'); localStorage.setItem(K.exp, String(Date.now() + 86_400_000))
  return true
}
export function getDemoFavorites() {
  const s = readJson(K.fav, { videos: [], sentences: [], vocabs: [] })
  if (Array.isArray(s)) return { videos: s.filter((i) => i.itemType === 'video').map((i) => i.itemId), sentences: s.filter((i) => i.itemType === 'sentence'), vocabs: s.filter((i) => i.itemType === 'vocab') }
  return { videos: Array.isArray(s.videos) ? s.videos : [], sentences: Array.isArray(s.sentences) ? s.sentences : [], vocabs: Array.isArray(s.vocabs) ? s.vocabs : [] }
}
export function setDemoFavorite(itemType, itemId, videoId, favorite) {
  const f = getDemoFavorites()
  const key = itemType === 'video' ? 'videos' : itemType === 'vocab' ? 'vocabs' : 'sentences'
  if (itemType === 'video') f.videos = favorite ? [...new Set([...f.videos.map(String), String(itemId)])] : f.videos.filter((id) => String(id) !== String(itemId))
  else { const rest = f[key].filter((i) => String(i.itemId) !== String(itemId)); f[key] = favorite ? [...rest, { itemId, videoId }] : rest }
  localStorage.setItem(K.fav, JSON.stringify(f)); emit(); return f
}
export function getDemoNotebooks() {
  const nbs = readJson(K.nb, [])
  return Array.isArray(nbs) ? nbs.map((n) => ({ ...n, items: Array.isArray(n.items) ? n.items : [] })) : []
}
export function createDemoNotebook(name) {
  const nb = { id: 'demo-nb-' + Date.now(), name, items: [], createdAt: new Date().toISOString() }
  localStorage.setItem(K.nb, JSON.stringify([...getDemoNotebooks(), nb])); emit(); return nb
}
export function addDemoNotebookItem(nbId, itemType, itemId, videoId) {
  const nbs = getDemoNotebooks(), nb = nbs.find((i) => i.id === nbId)
  if (!nb) return false
  if (!nb.items.some((i) => i.itemType === itemType && String(i.itemId) === String(itemId))) {
    nb.items.push({ itemType, itemId, videoId, addedAt: new Date().toISOString() })
    localStorage.setItem(K.nb, JSON.stringify(nbs)); emit()
  }
  return true
}
export const getDemoProgress = () => { const p = readJson(K.prog, []); return Array.isArray(p) ? p.map(String) : [] }
export function setDemoProgress(videoId, studied) {
  const rest = getDemoProgress().filter((id) => id !== String(videoId))
  const next = studied ? [...rest, String(videoId)] : rest
  localStorage.setItem(K.prog, JSON.stringify(next)); emit(); return next
}
export const getDemoCounts = () => { const f = getDemoFavorites(); return { favorites: f.vocabs.length + f.sentences.length, notebooks: getDemoNotebooks().length } }
