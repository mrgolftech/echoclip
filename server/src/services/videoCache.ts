import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { onVideosChanged, queryAll, queryOne } from '../db/connection';
import { TranscriptItem, Video, VideoResponse, VocabItem } from '../types';

interface IndexedSubtitle {
  sub_index: number; start_sec: number; end_sec: number;
  en_text: string; cn_text: string; en_lower: string; cn_lower: string; total_len: number;
}
interface SearchEntry { summary: VideoResponse; blob: string; subtitles: IndexedSubtitle[]; }
interface VocabOccurrence { video_id: string; episode: number; title: string; cover?: string; vocab: VocabItem; }
interface MetaEntry { dbId: number; ascIdx: number; summary: VideoResponse; }
interface MetaCache {
  listDesc: MetaEntry[]; listAsc: MetaEntry[];
  byEpisode: Map<number, MetaEntry>; byDbId: Map<number, MetaEntry>; byOriginalId: Map<string, MetaEntry>;
  fullByDbId: Map<number, VideoResponse>;
  epJsonByEp: Map<number, string>;
  idJsonById: Map<string, string>;
  listJsonCache: Map<string, string>;
}

export type MediaSourceMode = 'cdn' | 'local' | 'local-first';

let metaCache: MetaCache | null = null;
let searchIndex: SearchEntry[] | null = null;
let searchResultCache = new Map<string, { totalHits: number; results: any[] }>();
let vocabIndex: Map<string, VocabOccurrence[]> | null = null;
let currentMediaSource: MediaSourceMode = config.media.source;

const clearAll = () => { metaCache = null; searchIndex = null; searchResultCache.clear(); vocabIndex = null; };
onVideosChanged(clearAll);

export const invalidateVideoCache = clearAll;
export const getMediaSourceMode = (): MediaSourceMode => currentMediaSource;
export function setMediaSourceMode(mode: MediaSourceMode): MediaSourceMode {
  currentMediaSource = mode;
  clearAll();
  return currentMediaSource;
}

function parseArr<T>(raw?: string): T[] {
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
}

function resolveMedia(episode: number, prefix: 'cover' | 'video' | 'audio', cdnUrl?: string): string | undefined {
  const dirName = String(episode).padStart(4, '0');
  const epDir = path.join(config.media.path, dirName);
  if (prefix === 'cover') {
    try {
      const customPath = path.join(epDir, 'cover-custom.webp');
      if (fs.existsSync(customPath)) {
        const st = fs.statSync(customPath);
        if (st.size > 0) return `/media/${dirName}/cover-custom.webp?v=${Math.floor(st.mtimeMs)}`;
      }
      if (fs.existsSync(epDir)) {
        const m = fs.readdirSync(epDir).find((f) => f.startsWith('cover.') && !f.endsWith('.part'));
        if (m) {
          const st = fs.statSync(path.join(epDir, m));
          if (st.size > 0) return `/media/${dirName}/${m}?v=${Math.floor(st.mtimeMs)}`;
        }
      }
    } catch {}
    return undefined;
  }
  if (currentMediaSource === 'cdn') return cdnUrl;
  try {
    if (fs.existsSync(epDir)) {
      const m = fs.readdirSync(epDir).find((f) => f.startsWith(`${prefix}.`) && !f.endsWith('.part'));
      if (m) return `/media/${dirName}/${m}`;
    }
  } catch {}
  return currentMediaSource === 'local' ? undefined : cdnUrl;
}

function getMeta(): MetaCache {
  if (metaCache) return metaCache;
  const rows = queryAll(
    'SELECT id, episode, source_episode, original_id, title, author, duration, category, level, accent, gender, cover_url, video_url, audio_url, youtube_url, has_deep_reading FROM videos ORDER BY episode DESC'
  ) as Video[];
  const listDesc: MetaEntry[] = [];
  const byEpisode = new Map<number, MetaEntry>();
  const byDbId = new Map<number, MetaEntry>();
  const byOriginalId = new Map<string, MetaEntry>();
  const total = rows.length;

  for (let i = 0; i < total; i++) {
    const v = rows[i];
    const extId = v.original_id || String(v.id);
    const mediaEp = v.source_episode ?? v.episode;
    const summary: VideoResponse = {
      id: extId, episode: v.episode, title: v.title, author: v.author, duration: v.duration,
      category: v.category, level: v.level, accent: v.accent, gender: v.gender,
      cover: resolveMedia(mediaEp, 'cover', v.cover_url),
      video_url: resolveMedia(mediaEp, 'video', v.video_url),
      audio_url: resolveMedia(mediaEp, 'audio', v.audio_url),
      youtube_url: v.youtube_url, has_deep_reading: v.has_deep_reading === 1,
    };
    const entry: MetaEntry = { dbId: Number(v.id), ascIdx: total - 1 - i, summary };
    listDesc.push(entry);
    byEpisode.set(v.episode, entry);
    byDbId.set(entry.dbId, entry);
    if (v.original_id) byOriginalId.set(String(v.original_id), entry);
  }
  metaCache = {
    listDesc, listAsc: [...listDesc].reverse(), byEpisode, byDbId, byOriginalId,
    fullByDbId: new Map(), epJsonByEp: new Map(), idJsonById: new Map(), listJsonCache: new Map(),
  };
  return metaCache;
}

function loadFull(m: MetaCache, entry: MetaEntry): VideoResponse {
  let full = m.fullByDbId.get(entry.dbId);
  if (!full) {
    const row = queryOne('SELECT transcript, vocab FROM videos WHERE id = ?', [entry.dbId]) as { transcript?: string; vocab?: string } | undefined;
    full = { ...entry.summary, transcript: parseArr<TranscriptItem>(row?.transcript), vocab: parseArr<VocabItem>(row?.vocab) };
    m.fullByDbId.set(entry.dbId, full);
  }
  return full;
}

function lookupMetaByExternalId(m: MetaCache, rawId: string | number): MetaEntry | undefined {
  const key = String(rawId);
  const byOrig = m.byOriginalId.get(key);
  if (byOrig) return byOrig;
  if (/^\d+$/.test(key)) return m.byDbId.get(Number(key));
  return undefined;
}

export const getDatabaseVideoId = (videoId: string | number): number | null =>
  lookupMetaByExternalId(getMeta(), videoId)?.dbId ?? null;

export const getTotalVideoCount = (): number => getMeta().listDesc.length;

export function listCachedVideos(filters: {
  category?: string; level?: string; accent?: string; gender?: string;
  author?: string; sort?: string; includeTranscript?: boolean;
}): VideoResponse[] {
  const m = getMeta();
  const src = filters.sort === 'asc' ? m.listAsc : m.listDesc;
  const { category, level, accent, gender, author, includeTranscript } = filters;
  const out: VideoResponse[] = [];
  for (const item of src) {
    const s = item.summary;
    if (category && category !== '全部' && s.category !== category) continue;
    if (level && String(s.level ?? '') !== String(level)) continue;
    if (accent && accent !== '全部' && s.accent !== accent) continue;
    if (gender && gender !== '全部' && s.gender !== gender) continue;
    if (author && s.author !== author) continue;
    out.push(includeTranscript ? loadFull(m, item) : s);
  }
  return out;
}

export function getCachedVideoListJson(filters: Parameters<typeof listCachedVideos>[0]): string {
  const m = getMeta();
  const key = [filters.category || '', filters.level || '', filters.accent || '', filters.gender || '', filters.author || '', filters.sort || 'desc', filters.includeTranscript ? '1' : '0'].join('|');
  let json = m.listJsonCache.get(key);
  if (!json) {
    const data = listCachedVideos(filters);
    json = JSON.stringify({ success: true, data, count: data.length });
    if (m.listJsonCache.size < 64 && !filters.includeTranscript) m.listJsonCache.set(key, json);
  }
  return json;
}

export function getCachedVideoByEpisode(episode: number): VideoResponse | undefined {
  const m = getMeta();
  const entry = m.byEpisode.get(episode);
  if (!entry) return undefined;
  const prev = entry.ascIdx > 0 ? m.listAsc[entry.ascIdx - 1].summary : undefined;
  const next = entry.ascIdx < m.listAsc.length - 1 ? m.listAsc[entry.ascIdx + 1].summary : undefined;
  return {
    ...loadFull(m, entry),
    ...(prev ? { prevVideo: { id: prev.id, episode: prev.episode, title: prev.title } } : {}),
    ...(next ? { nextVideo: { id: next.id, episode: next.episode, title: next.title } } : {}),
  };
}

export function getCachedVideoByEpisodeJson(episode: number): string | undefined {
  const m = getMeta();
  let json = m.epJsonByEp.get(episode);
  if (!json) {
    const data = getCachedVideoByEpisode(episode);
    if (!data) return undefined;
    json = JSON.stringify({ success: true, data });
    m.epJsonByEp.set(episode, json);
  }
  return json;
}

export function getCachedVideoById(id: string): VideoResponse | undefined {
  const m = getMeta();
  const entry = lookupMetaByExternalId(m, id);
  return entry ? loadFull(m, entry) : undefined;
}

export function getCachedVideoByIdJson(id: string): string | undefined {
  const m = getMeta();
  const key = String(id);
  let json = m.idJsonById.get(key);
  if (!json) {
    const data = getCachedVideoById(key);
    if (!data) return undefined;
    json = JSON.stringify({ success: true, data });
    m.idJsonById.set(key, json);
  }
  return json;
}

function getSearchIndex(): SearchEntry[] {
  if (searchIndex) return searchIndex;
  const m = getMeta();
  const rows = queryAll('SELECT id, transcript FROM videos ORDER BY episode DESC') as { id: number; transcript?: string }[];
  searchIndex = [];
  for (const row of rows) {
    const entry = m.byDbId.get(Number(row.id));
    if (!entry) continue;
    const tr = parseArr<TranscriptItem>(row.transcript);
    const subtitles: IndexedSubtitle[] = new Array(tr.length);
    const parts: string[] = new Array(tr.length * 2);
    for (let i = 0; i < tr.length; i++) {
      const sub = tr[i];
      const en = String(sub.text || '');
      const cn = String(sub.cn || '');
      const enL = en.toLowerCase();
      const cnL = cn.toLowerCase();
      subtitles[i] = { sub_index: i, start_sec: Number(sub.start) || 0, end_sec: Number(sub.end) || 0, en_text: en, cn_text: cn, en_lower: enL, cn_lower: cnL, total_len: Math.max(en.length + cn.length, 1) };
      parts[i * 2] = enL;
      parts[i * 2 + 1] = cnL;
    }
    searchIndex.push({ summary: entry.summary, blob: parts.join('\n'), subtitles });
  }
  return searchIndex;
}

export function searchCachedTranscripts(searchQuery: string) {
  const q = searchQuery.toLowerCase();
  const hit = searchResultCache.get(q);
  if (hit) return hit;
  const idx = getSearchIndex();
  const re = new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const qLen = q.length;
  const countSub = (t: string) => {
    let c = 0, p = 0;
    while ((p = t.indexOf(q, p)) !== -1) { c++; p += qLen; }
    return c;
  };
  const results: any[] = [];
  let totalHits = 0;
  for (const entry of idx) {
    if (entry.blob.indexOf(q) === -1) continue;
    const matches: any[] = [];
    for (const sub of entry.subtitles) {
      const enHits = sub.en_lower.indexOf(q) !== -1 ? countSub(sub.en_lower) : 0;
      const cnHits = sub.cn_lower.indexOf(q) !== -1 ? countSub(sub.cn_lower) : 0;
      const mc = enHits + cnHits;
      if (!mc) continue;
      matches.push({
        sub_index: sub.sub_index, start_sec: sub.start_sec, end_sec: sub.end_sec,
        en_text: sub.en_text, cn_text: sub.cn_text,
        en_html: enHits ? sub.en_text.replace(re, '<mark>$1</mark>') : sub.en_text,
        cn_html: cnHits ? sub.cn_text.replace(re, '<mark>$1</mark>') : sub.cn_text,
        rank: mc / sub.total_len,
      });
    }
    if (!matches.length) continue;
    totalHits += matches.length;
    matches.sort((a, b) => b.rank - a.rank || a.sub_index - b.sub_index);
    results.push({
      video_id: entry.summary.id, episode: entry.summary.episode, title: entry.summary.title,
      cover: entry.summary.cover, hit_count: matches.length, max_rank: matches[0].rank, hits: matches.slice(0, 5),
    });
  }
  results.sort((a, b) => b.max_rank - a.max_rank || b.episode - a.episode);
  const out = { totalHits, results };
  if (searchResultCache.size >= 128) searchResultCache.clear();
  searchResultCache.set(q, out);
  return out;
}

function getVocabIndex(): Map<string, VocabOccurrence[]> {
  if (vocabIndex) return vocabIndex;
  const m = getMeta();
  const rows = queryAll('SELECT id, episode, original_id, title, cover_url, vocab FROM videos ORDER BY episode DESC') as Video[];
  vocabIndex = new Map();
  for (const v of rows) {
    const extId = v.original_id || String(v.id);
    const cover = m.byEpisode.get(v.episode)?.summary.cover;
    const seen = new Set<string>();
    for (const item of parseArr<VocabItem>(v.vocab)) {
      const k = item?.word?.toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      let list = vocabIndex.get(k);
      if (!list) { list = []; vocabIndex.set(k, list); }
      list.push({ video_id: extId, episode: v.episode, title: v.title, cover, vocab: item });
    }
  }
  return vocabIndex;
}

export function getCachedVocabOccurrences(word: string, excludeVideoId?: string): VocabOccurrence[] {
  const list = getVocabIndex().get(word.toLowerCase()) || [];
  return excludeVideoId ? list.filter((i) => String(i.video_id) !== String(excludeVideoId)) : list;
}

export function rebuildCachedSubtitleIndex() {
  clearAll();
  const idx = getSearchIndex();
  return { videosProcessed: idx.length, subtitlesIndexed: idx.reduce((s, e) => s + e.subtitles.length, 0) };
}
