import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { Request, Response } from 'express';
import { config } from '../config';
import { onVideosChanged, queryAll, queryOne } from '../db/connection';
import { TranscriptItem, Video, VideoResponse, VocabItem } from '../types';
import { getVocabCatalog } from './vocabCatalog';

export interface CachedPayload { raw: Buffer; gzip: Buffer; br: Buffer; etag: string; }

function makePayload(obj: unknown): CachedPayload {
  const raw = Buffer.from(JSON.stringify(obj), 'utf-8');
  const gzip = zlib.gzipSync(raw, { level: 6 });
  const br = zlib.brotliCompressSync(raw, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
    },
  });
  const hash = crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 16);
  return { raw, gzip, br, etag: `W/"${raw.length.toString(16)}-${hash}"` };
}

export function sendCachedPayload(req: Request, res: Response, payload: CachedPayload) {
  res.setHeader('ETag', payload.etag);
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
  const inm = String(req.headers['if-none-match'] || '');
  if (inm && (inm === payload.etag || inm.includes(payload.etag))) return res.status(304).end();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const ae = String(req.headers['accept-encoding'] || '');
  if (payload.raw.length >= 1024 && ae.includes('br')) {
    res.setHeader('Content-Encoding', 'br');
    res.setHeader('Content-Length', String(payload.br.length));
    return res.end(payload.br);
  }
  if (payload.raw.length >= 1024 && ae.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(payload.gzip.length));
    return res.end(payload.gzip);
  }
  res.setHeader('Content-Length', String(payload.raw.length));
  return res.end(payload.raw);
}

interface IndexedSubtitle {
  sub_index: number; start_sec: number; end_sec: number;
  en_text: string; cn_text: string; en_lower: string; cn_lower: string; total_len: number;
}
interface SearchEntry { summary: VideoResponse; blob: string; subtitles: IndexedSubtitle[]; }
interface SearchIndexState { entries: SearchEntry[]; wordsPerMask: number; bigramMap: Map<string, Uint32Array>; }
interface VocabOccurrence { video_id: string; episode: number; title: string; cover?: string; vocab: VocabItem; }
interface MetaEntry { dbId: number; ascIdx: number; summary: VideoResponse; }
interface MetaCache {
  listDesc: MetaEntry[]; listAsc: MetaEntry[];
  byEpisode: Map<number, MetaEntry>; byDbId: Map<number, MetaEntry>; byOriginalId: Map<string, MetaEntry>;
  fullByDbId: Map<number, VideoResponse>;
  epPayloadByEp: Map<number, CachedPayload>;
  idPayloadById: Map<string, CachedPayload>;
  listPayloadCache: Map<string, CachedPayload>;
}

export type MediaSourceMode = 'cdn' | 'local' | 'local-first';

let metaCache: MetaCache | null = null;
let searchIndex: SearchIndexState | null = null;
let searchPayloadCache = new Map<string, CachedPayload>();
let clipsPayloadCache = new Map<string, CachedPayload>();
let clipStatsCache = new Map<string, { clipCount: number; clipEpisodeCount: number }>();
let vocabIndex: Map<string, VocabOccurrence[]> | null = null;
let currentMediaSource: MediaSourceMode = config.media.source;

const clearAll = () => { metaCache = null; searchIndex = null; searchPayloadCache.clear(); clipsPayloadCache.clear(); clipStatsCache.clear(); vocabIndex = null; };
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
    fullByDbId: new Map(), epPayloadByEp: new Map(), idPayloadById: new Map(), listPayloadCache: new Map(),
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

export function getCachedVideoListPayload(filters: Parameters<typeof listCachedVideos>[0]): CachedPayload {
  const m = getMeta();
  const key = [filters.category || '', filters.level || '', filters.accent || '', filters.gender || '', filters.author || '', filters.sort || 'desc', filters.includeTranscript ? '1' : '0'].join('|');
  let payload = m.listPayloadCache.get(key);
  if (!payload) {
    const data = listCachedVideos(filters);
    payload = makePayload({ success: true, data, count: data.length });
    if (m.listPayloadCache.size < 64 && !filters.includeTranscript) m.listPayloadCache.set(key, payload);
  }
  return payload;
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

export function getCachedVideoByEpisodePayload(episode: number): CachedPayload | undefined {
  const m = getMeta();
  let payload = m.epPayloadByEp.get(episode);
  if (!payload) {
    const data = getCachedVideoByEpisode(episode);
    if (!data) return undefined;
    payload = makePayload({ success: true, data });
    m.epPayloadByEp.set(episode, payload);
  }
  return payload;
}

export function getCachedVideoById(id: string): VideoResponse | undefined {
  const m = getMeta();
  const entry = lookupMetaByExternalId(m, id);
  return entry ? loadFull(m, entry) : undefined;
}

export function getCachedVideoByIdPayload(id: string): CachedPayload | undefined {
  const m = getMeta();
  const key = String(id);
  let payload = m.idPayloadById.get(key);
  if (!payload) {
    const data = getCachedVideoById(key);
    if (!data) return undefined;
    payload = makePayload({ success: true, data });
    m.idPayloadById.set(key, payload);
  }
  return payload;
}

function getSearchIndex(): SearchIndexState {
  if (searchIndex) return searchIndex;
  const m = getMeta();
  const rows = queryAll('SELECT id, transcript FROM videos ORDER BY episode DESC') as { id: number; transcript?: string }[];
  const entries: SearchEntry[] = [];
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
    entries.push({ summary: entry.summary, blob: parts.join('\n'), subtitles });
  }
  const wordsPerMask = Math.max(1, Math.ceil(entries.length / 32));
  const bigramMap = new Map<string, Uint32Array>();
  for (let ei = 0; ei < entries.length; ei++) {
    const blob = entries[ei].blob;
    const wi = ei >>> 5;
    const bit = 1 << (ei & 31);
    for (let i = 0; i < blob.length - 1; i++) {
      const c1 = blob.charCodeAt(i), c2 = blob.charCodeAt(i + 1);
      if (c1 <= 32 || c2 <= 32) continue;
      const g = blob.slice(i, i + 2);
      let mask = bigramMap.get(g);
      if (!mask) { mask = new Uint32Array(wordsPerMask); bigramMap.set(g, mask); }
      mask[wi] |= bit;
    }
  }
  searchIndex = { entries, wordsPerMask, bigramMap };
  return searchIndex;
}

function candidateEntryIndices(idx: SearchIndexState, q: string): number[] | null {
  const grams: string[] = [];
  for (let i = 0; i < q.length - 1; i++) {
    if (q.charCodeAt(i) > 32 && q.charCodeAt(i + 1) > 32) grams.push(q.slice(i, i + 2));
  }
  if (!grams.length) return null;
  const masks: Uint32Array[] = [];
  for (const g of grams) {
    const m = idx.bigramMap.get(g);
    if (!m) return [];
    masks.push(m);
  }
  const out: number[] = [];
  for (let wi = 0; wi < idx.wordsPerMask; wi++) {
    let bits = masks[0][wi];
    for (let mi = 1; mi < masks.length && bits; mi++) bits &= masks[mi][wi];
    while (bits) {
      const lsb = bits & -bits;
      const ei = (wi << 5) + (31 - Math.clz32(lsb));
      if (ei < idx.entries.length) out.push(ei);
      bits ^= lsb;
    }
  }
  return out;
}

export function searchCachedTranscriptsPayload(searchQuery: string): CachedPayload {
  const q = searchQuery.toLowerCase();
  const hit = searchPayloadCache.get(q);
  if (hit) return hit;
  const idx = getSearchIndex();
  const candidates = candidateEntryIndices(idx, q);
  const re = new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const qLen = q.length;
  const countSub = (t: string) => {
    let c = 0, p = 0;
    while ((p = t.indexOf(q, p)) !== -1) { c++; p += qLen; }
    return c;
  };
  const results: any[] = [];
  let totalHits = 0;
  const iterEntries = candidates ? candidates.map((i) => idx.entries[i]) : idx.entries;
  for (const entry of iterEntries) {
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
  const payload = makePayload({
    success: true, query: searchQuery, lang: /^[\x00-\x7F]+$/.test(searchQuery) ? 'en' : 'zh',
    total_hits: totalHits, video_count: results.length, results,
  });
  if (searchPayloadCache.size >= 128) searchPayloadCache.clear();
  searchPayloadCache.set(q, payload);
  return payload;
}

export interface ClipSearchOptions {
  accent?: string;
  preferOtherOf?: string;
  pin?: string;
  limit?: number;
}

export function searchCachedClipsPayload(searchQuery: string, opts: ClipSearchOptions = {}): CachedPayload {
  const trimmed = searchQuery.trim();
  const q = trimmed.toLowerCase();
  const accentFilter = opts.accent && opts.accent !== '全部' ? opts.accent.trim() : '';
  const preferOther = opts.preferOtherOf ? String(opts.preferOtherOf).trim() : '';
  const pin = opts.pin ? String(opts.pin).trim() : '';
  const limit = Math.min(Math.max(Number(opts.limit) || 40, 1), 80);
  const cacheKey = `${q}|${accentFilter}|${preferOther}|${pin}|${limit}`;
  const hit = clipsPayloadCache.get(cacheKey);
  if (hit) return hit;

  const idx = getSearchIndex();
  const candidates = candidateEntryIndices(idx, q);
  const iterEntries = candidates ? candidates.map((i) => idx.entries[i]) : idx.entries;
  const isAscii = /^[\x00-\x7F]+$/.test(trimmed);
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRe = isAscii ? new RegExp(`(?:^|[^a-z0-9'])${escaped}(?=$|[^a-z0-9'])`, 'i') : null;

  const collect = (useBoundary: boolean) => {
    const perVideo: { entry: SearchEntry; subs: IndexedSubtitle[]; isSame: boolean }[] = [];
    for (const entry of iterEntries) {
      if (entry.blob.indexOf(q) === -1) continue;
      if (!entry.summary.video_url) continue;
      const matched: IndexedSubtitle[] = [];
      for (const sub of entry.subtitles) {
        if (sub.end_sec <= sub.start_sec) continue;
        const ok = useBoundary && boundaryRe
          ? boundaryRe.test(sub.en_text)
          : (sub.en_lower.indexOf(q) !== -1 || (!isAscii && sub.cn_lower.indexOf(q) !== -1));
        if (ok) matched.push(sub);
      }
      if (!matched.length) continue;
      matched.sort((a, b) => Math.abs(a.en_text.length - 75) - Math.abs(b.en_text.length - 75) || a.sub_index - b.sub_index);
      const isSame = Boolean(preferOther && (String(entry.summary.id) === preferOther || String(entry.summary.episode) === preferOther));
      perVideo.push({ entry, subs: matched.slice(0, 2), isSame });
    }
    return perVideo;
  };

  let matchMode: 'word' | 'substring' = 'word';
  let grouped = boundaryRe ? collect(true) : [];
  if (!grouped.length) {
    matchMode = 'substring';
    grouped = collect(false);
  }

  grouped.sort((a, b) => Number(a.isSame) - Number(b.isSame) || b.entry.summary.episode - a.entry.summary.episode);

  const accentCounts = new Map<string, number>();
  const flatAll: any[] = [];
  for (let round = 0; round < 2; round++) {
    for (const g of grouped) {
      const sub = g.subs[round];
      if (!sub) continue;
      const s = g.entry.summary;
      const acc = s.accent || '美音';
      accentCounts.set(acc, (accentCounts.get(acc) || 0) + 1);
      if (accentFilter && acc !== accentFilter) continue;
      const prevSub = g.entry.subtitles[sub.sub_index - 1];
      const nextSub = g.entry.subtitles[sub.sub_index + 1];
      flatAll.push({
        clip_id: `${s.episode}:${sub.sub_index}`,
        video_id: s.id, episode: s.episode, title: s.title, author: s.author || '',
        accent: acc, category: s.category || '', level: s.level || '',
        cover: s.cover, video_url: s.video_url, audio_url: s.audio_url,
        sub_index: sub.sub_index, start_sec: sub.start_sec, end_sec: sub.end_sec,
        en_text: sub.en_text, cn_text: sub.cn_text,
        prev_en: prevSub?.en_text || '', next_en: nextSub?.en_text || '',
        is_current_video: g.isSame,
      });
    }
  }

  if (pin) {
    const pinIdx = flatAll.findIndex((c) => c.clip_id === pin);
    if (pinIdx > 0) {
      const [pinned] = flatAll.splice(pinIdx, 1);
      flatAll.unshift(pinned);
    } else if (pinIdx === -1 && /^\d+:\d+$/.test(pin)) {
      const [epStr, subStr] = pin.split(':');
      const epNum = Number(epStr);
      const subIdx = Number(subStr);
      const entry = idx.entries.find((e) => e.summary.episode === epNum);
      const sub = entry?.subtitles[subIdx];
      if (entry && sub && entry.summary.video_url && sub.end_sec > sub.start_sec) {
        const s = entry.summary;
        flatAll.unshift({
          clip_id: pin, video_id: s.id, episode: s.episode, title: s.title, author: s.author || '',
          accent: s.accent || '美音', category: s.category || '', level: s.level || '',
          cover: s.cover, video_url: s.video_url, audio_url: s.audio_url,
          sub_index: sub.sub_index, start_sec: sub.start_sec, end_sec: sub.end_sec,
          en_text: sub.en_text, cn_text: sub.cn_text,
          prev_en: entry.subtitles[subIdx - 1]?.en_text || '', next_en: entry.subtitles[subIdx + 1]?.en_text || '',
          is_current_video: false,
        });
      }
    }
  }

  const accents = Array.from(accentCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  const totalAll = accents.reduce((sum, item) => sum + item.count, 0);
  const payload = makePayload({
    success: true, query: trimmed, match_mode: matchMode,
    accent: accentFilter || '全部', total_all: totalAll, total: flatAll.length,
    accents, clips: flatAll.slice(0, limit),
  });
  if (clipsPayloadCache.size >= 128) clipsPayloadCache.clear();
  clipsPayloadCache.set(cacheKey, payload);
  return payload;
}

export function getCachedClipStats(searchQuery: string): { clipCount: number; clipEpisodeCount: number } {
  const trimmed = String(searchQuery || '').trim();
  const q = trimmed.toLowerCase();
  if (!q) return { clipCount: 0, clipEpisodeCount: 0 };
  const hit = clipStatsCache.get(q);
  if (hit) return hit;

  const idx = getSearchIndex();
  const candidates = candidateEntryIndices(idx, q);
  const iterEntries = candidates ? candidates.map((i) => idx.entries[i]) : idx.entries;
  const isAscii = /^[\x00-\x7F]+$/.test(trimmed);
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRe = isAscii ? new RegExp(`(?:^|[^a-z0-9'])${escaped}(?=$|[^a-z0-9'])`, 'i') : null;

  const countMatches = (useBoundary: boolean) => {
    let clipEpisodeCount = 0;
    let clipCount = 0;
    for (const entry of iterEntries) {
      if (entry.blob.indexOf(q) === -1 || !entry.summary.video_url) continue;
      let matched = 0;
      for (const sub of entry.subtitles) {
        if (sub.end_sec <= sub.start_sec) continue;
        const ok = useBoundary && boundaryRe
          ? boundaryRe.test(sub.en_text)
          : (sub.en_lower.indexOf(q) !== -1 || (!isAscii && sub.cn_lower.indexOf(q) !== -1));
        if (ok) {
          matched++;
          if (matched >= 2) break;
        }
      }
      if (matched > 0) {
        clipEpisodeCount++;
        clipCount += matched;
      }
    }
    return { clipCount, clipEpisodeCount };
  };

  let stats = boundaryRe ? countMatches(true) : { clipCount: 0, clipEpisodeCount: 0 };
  if (stats.clipEpisodeCount === 0) stats = countMatches(false);
  if (clipStatsCache.size >= 8192) clipStatsCache.clear();
  clipStatsCache.set(q, stats);
  return stats;
}

export function getCachedClipPayload(episode: number, subIndex: number): CachedPayload | null {
  if (!Number.isInteger(episode) || episode <= 0 || !Number.isInteger(subIndex) || subIndex < 0) return null;
  const idx = getSearchIndex();
  const entry = idx.entries.find((e) => e.summary.episode === episode);
  if (!entry || !entry.summary.video_url) return null;
  const sub = entry.subtitles[subIndex];
  if (!sub) return null;
  const s = entry.summary;
  const prevSub = entry.subtitles[subIndex - 1];
  const nextSub = entry.subtitles[subIndex + 1];
  const clip = {
    clip_id: `${s.episode}:${sub.sub_index}`,
    video_id: s.id, episode: s.episode, title: s.title, author: s.author || '',
    accent: s.accent || '美音', category: s.category || '', level: s.level || '',
    cover: s.cover, video_url: s.video_url, audio_url: s.audio_url,
    sub_index: sub.sub_index, start_sec: sub.start_sec, end_sec: sub.end_sec,
    en_text: sub.en_text, cn_text: sub.cn_text,
    prev_en: prevSub?.en_text || '', next_en: nextSub?.en_text || '',
    is_current_video: false,
  };
  return makePayload({ success: true, clip });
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

export function warmVideoCache() {
  getCachedVideoListPayload({ sort: 'desc' });
  getSearchIndex();
  getVocabCatalog();
}

export function rebuildCachedSubtitleIndex() {
  clearAll();
  const idx = getSearchIndex();
  return { videosProcessed: idx.entries.length, subtitlesIndexed: idx.entries.reduce((s, e) => s + e.subtitles.length, 0) };
}
