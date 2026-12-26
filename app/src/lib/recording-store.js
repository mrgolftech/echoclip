const DATABASE_NAME = 'biubiu-recordings'
const STORE_NAME = 'recordings'

class RecordingStore {
  constructor(indexedDb = globalThis.indexedDB) { this.indexedDb = indexedDb; this.db = null }
  async open() {
    if (this.db) return this.db
    if (!this.indexedDb) throw new Error('当前浏览器不支持 IndexedDB')
    this.db = await new Promise((resolve, reject) => {
      const req = this.indexedDb.open(DATABASE_NAME, 1)
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME) }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return this.db
  }
  key(vid, idx) { return 'video_' + vid + '_subtitle_' + idx }
  async save(vid, idx, blob, meta = {}) {
    const [db, data] = await Promise.all([this.open(), blob.arrayBuffer()])
    const record = {
      data,
      type: blob.type || '',
      duration: Number.isFinite(meta.duration) ? meta.duration : null,
      updatedAt: meta.updatedAt || Date.now(),
    }
    await this.runRequest(db, 'readwrite', (s) => s.put(record, this.key(vid, idx)))
  }
  async getEntry(vid, idx) {
    const v = await this.runRequest(await this.open(), 'readonly', (s) => s.get(this.key(vid, idx)))
    if (!v) return null
    return {
      blob: new Blob([v.data], { type: v.type || '' }),
      duration: Number.isFinite(v.duration) ? v.duration : null,
      updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : null,
    }
  }
  async get(vid, idx) {
    const entry = await this.getEntry(vid, idx)
    return entry ? entry.blob : null
  }
  async delete(vid, idx) { await this.runRequest(await this.open(), 'readwrite', (s) => s.delete(this.key(vid, idx))) }
  async getIndicesForVideo(vid) {
    const prefix = 'video_' + vid + '_subtitle_'
    const keys = await this.runRequest(await this.open(), 'readonly', (s) => s.getAllKeys())
    return keys.filter((k) => typeof k === 'string' && k.startsWith(prefix)).map((k) => Number.parseInt(k.slice(prefix.length), 10)).filter(Number.isInteger)
  }
  runRequest(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode), req = fn(tx.objectStore(STORE_NAME))
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); tx.onerror = () => reject(tx.error)
    })
  }
}

export const recordingStore = new RecordingStore()
export { DATABASE_NAME, STORE_NAME, RecordingStore }
