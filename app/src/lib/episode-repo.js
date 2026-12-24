import api from '../services/api'
import {
  addDemoNotebookItem,
  createDemoNotebook,
  getDemoFavorites,
  getDemoNotebooks,
  getDemoProgress,
  setDemoFavorite,
  setDemoProgress,
} from './demo-storage.js'
import { unwrap } from './media-utils.js'

const unwrapList = (res) => { const d = unwrap(res); return Array.isArray(d) ? d : [] }
const mapNotebook = (n) => ({
  ...n,
  sentenceCount: n.sentenceCount ?? n.sentence_count ?? (Array.isArray(n.items) ? n.items.filter((i) => i.itemType === 'sentence').length : 0),
  vocabCount: n.vocabCount ?? n.vocab_count ?? (Array.isArray(n.items) ? n.items.filter((i) => i.itemType === 'vocab').length : 0),
})

export function createEpisodeRepo(demoMode) {
  return {
    async loadMeta(videoId) {
      const vid = String(videoId)
      if (demoMode) {
        const favs = getDemoFavorites()
        return {
          sentenceFavoriteIds: Object.fromEntries(favs.sentences.filter((i) => String(i.videoId) === vid).map((i) => [String(i.itemId), true])),
          vocabFavoriteIds: Object.fromEntries(favs.vocabs.filter((i) => String(i.videoId) === vid).map((i) => [String(i.itemId), true])),
          isVideoFavorite: favs.videos.some((id) => String(id) === vid),
          videoFavoriteId: null,
          isVideoStudied: getDemoProgress().includes(vid),
          notes: {},
        }
      }
      const [fRes, pRes, nRes] = await Promise.allSettled([api.getFavorites(), api.getProgress(), api.getNotes(videoId)])
      const favs = fRes.status === 'fulfilled' ? unwrapList(fRes.value) : []
      const prog = pRes.status === 'fulfilled' ? unwrapList(pRes.value) : []
      const notesList = nRes.status === 'fulfilled' ? unwrapList(nRes.value) : []
      const vFav = favs.find((i) => String(i.video_id) === vid && (i.item_type === undefined || i.item_type === 'video'))
      return {
        sentenceFavoriteIds: Object.fromEntries(favs.filter((i) => String(i.video_id) === vid && i.item_type === 'sentence').map((i) => [String(i.item_id), i.id])),
        vocabFavoriteIds: Object.fromEntries(favs.filter((i) => String(i.video_id) === vid && i.item_type === 'vocab').map((i) => [String(i.item_id), i.id])),
        isVideoFavorite: Boolean(vFav),
        videoFavoriteId: vFav?.id ?? null,
        isVideoStudied: Boolean(prog.find((i) => String(i.video_id) === vid && Number(i.completed) === 1)),
        notes: Object.fromEntries(notesList.map((n) => [n.subtitle_index, n.content])),
      }
    },
    async toggleFavorite(videoId, itemType, itemId, curFavId) {
      const next = !curFavId
      if (demoMode) { setDemoFavorite(itemType, itemId, videoId, next); return next ? true : null }
      if (next) {
        const created = unwrap(await api.addFavorite(videoId, itemType, itemId), null)
        return created?.id ?? true
      }
      await api.removeFavorite(curFavId)
      return null
    },
    async saveProgress(videoId, lastSentence, completed) {
      if (demoMode) { if (completed !== undefined) setDemoProgress(videoId, Boolean(completed)); return }
      const payload = { video_id: videoId, item_type: 'video', item_id: String(videoId), last_sentence: lastSentence }
      if (completed !== undefined) payload.completed = Boolean(completed)
      await api.saveProgress(payload)
    },
    async getNotebooks() {
      const raw = demoMode ? getDemoNotebooks() : unwrap(await api.getNotebooks())
      const list = Array.isArray(raw) ? raw : raw?.notebooks
      return Array.isArray(list) ? list.map(mapNotebook) : []
    },
    async createNotebook(name) {
      const created = unwrap(demoMode ? createDemoNotebook(name) : await api.createNotebook(name), null)
      const nb = created?.notebook ?? created
      return nb?.id ? mapNotebook(nb) : null
    },
    async addNotebookItem(nbId, itemType, itemId, videoId) {
      return demoMode
        ? addDemoNotebookItem(nbId, itemType, itemId, videoId)
        : api.addNotebookItem(nbId, itemType, itemId, videoId)
    },
    async saveNote(videoId, idx, content) { return api.saveNote(videoId, idx, content) },
    async deleteNote(videoId, idx) { return api.deleteNote(videoId, idx) },
  }
}
