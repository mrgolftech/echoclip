import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { queryOne, run } from '../db/connection';
import { fetchAggregatedWord, fetchYoudaoVoice, RawDictPayload } from './dictUpstream';
import { getCachedClipStats, getCachedVideoById, getCachedVocabOccurrences } from './videoCache';

export interface DictLookupParams { term: string; videoId?: string | number; subtitleIndex?: number | null; detail?: boolean; }

const YOUDAO_SKIP_MS = 300_000;
const youdaoSkipUntil = new Map<string, number>();
const audioInFlight = new Map<string, Promise<string | null>>();
const dictMemCache = new Map<string, RawDictPayload>();
const ensuredDirs = new Set<string>();
const existingAudio = new Set<string>();

const normalizeTerm = (raw: string) => raw.trim().replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '').replace(/\s+/g, ' ');
const makeCacheKey = (t: string) => crypto.createHash('sha256').update(`builtin-dict|${t}`).digest('hex');
const fmtPhonetic = (raw?: string) => { const s = String(raw || '').trim(); return !s ? '' : s.startsWith('/') ? s : `/${s}/`; };

function lookupLocalVocab(term: string, videoId?: string): Record<string, any> | null {
  const occ = getCachedVocabOccurrences(term.toLowerCase());
  const picked = (videoId ? occ.find((o) => String(o.video_id) === String(videoId)) : null) || occ[0];
  if (!picked?.vocab) return null;
  const v = picked.vocab as any;
  const ex = Array.isArray(v.examples) ? v.examples : [];
  const coll = Array.isArray(v.collocations) ? v.collocations.map((c: any) => typeof c === 'string' ? { text: c, meaning: '' } : { text: c.text || c.en || '', meaning: c.meaning || c.cn || '' }) : [];
  return {
    word: v.word || term, pos: v.type || v.pos || '',
    phonetic_us: fmtPhonetic(v.ipa_us || v.phonetic_us), phonetic_uk: fmtPhonetic(v.ipa_uk || v.phonetic_uk),
    translation: v.meaning || v.translation || '', definition: v.definition || '',
    example_en: ex[0]?.en || '', example_zh: ex[0]?.cn || '', collocations: coll,
  };
}

function mapPayload(term: string, raw: RawDictPayload, ov: Record<string, any> | null) {
  const enDefs = Array.isArray(raw?.en_definitions) ? raw.en_definitions : [];
  const word = raw?.word || ov?.word || term;
  return {
    word, pos: ov?.pos || enDefs[0]?.part_of_speech || '',
    phonetic_us: fmtPhonetic(raw?.phonetic?.us) || ov?.phonetic_us || '',
    phonetic_uk: fmtPhonetic(raw?.phonetic?.uk) || ov?.phonetic_uk || '',
    translation: raw?.zh_brief || ov?.translation || '', definition: enDefs[0]?.definition || ov?.definition || '',
    en_definitions: enDefs, example_en: ov?.example_en || '', example_zh: ov?.example_zh || '',
    collocations: ov?.collocations || [], suggestions: Array.isArray(raw?.suggestions) ? raw.suggestions : [],
    did_you_mean: raw?.did_you_mean || '', clip_count: getCachedClipStats(word).clipCount,
  };
}

export async function lookupDictionary(params: DictLookupParams) {
  const term = normalizeTerm(params.term || '');
  if (!term) return { status: 400, error: '缺少 term 参数' };
  if (term.length > 64 || term.split(' ').length > 8 || !/^[A-Za-z0-9' -]+$/.test(term)) {
    return { status: 400, error: '请选择 1-8 个连续英文单词' };
  }
  const video = params.videoId !== undefined ? getCachedVideoById(String(params.videoId)) : undefined;
  const resolvedVid = video?.id ? String(video.id) : (params.videoId !== undefined ? String(params.videoId) : undefined);
  const termLower = term.toLowerCase();
  const cacheKey = makeCacheKey(termLower);
  const localVocab = lookupLocalVocab(term, resolvedVid);

  const mem = dictMemCache.get(cacheKey);
  if (mem && (!params.detail || mem.en_definitions?.length)) {
    return { status: 200, data: mapPayload(term, mem, localVocab), cacheKey, source: 'cache' };
  }
  const cached = queryOne('SELECT payload FROM dict_cache WHERE cache_key = ?', [cacheKey]);
  if (cached?.payload) {
    const parsed = JSON.parse(cached.payload) as RawDictPayload;
    if (!params.detail || parsed.en_definitions?.length) {
      if (dictMemCache.size >= 500) dictMemCache.clear();
      dictMemCache.set(cacheKey, parsed);
      return { status: 200, data: mapPayload(term, parsed, localVocab), cacheKey, source: 'cache' };
    }
  }
  try {
    const agg = await fetchAggregatedWord(termLower, params.detail !== false);
    if (agg) {
      run('INSERT OR REPLACE INTO dict_cache (cache_key, term, video_id, subtitle_index, payload, source) VALUES (?, ?, NULL, NULL, ?, ?)', [cacheKey, termLower, JSON.stringify(agg), 'builtin']);
      dictMemCache.set(cacheKey, agg);
      return { status: 200, data: mapPayload(term, agg, localVocab), cacheKey, source: 'builtin' };
    }
  } catch (err) { console.error('[Dict] Builtin lookup error:', err); }
  if (localVocab) return { status: 200, data: { ...localVocab, clip_count: getCachedClipStats(localVocab.word || term).clipCount }, cacheKey, source: 'vocab' };
  return { status: 404, error: '未找到该词条，请检查拼写或使用外部词典查询' };
}

export async function resolveWordAudioFile(rawWord: string, accent: 'us' | 'uk' = 'us'): Promise<string | null> {
  const word = normalizeTerm(rawWord || '').toLowerCase();
  if (!word || word.length > 40 || word.split(' ').length > 4 || !/^[a-z0-9' -]+$/.test(word)) return null;
  const accentDir = path.join(config.dict.audioCacheDir, accent);
  if (!ensuredDirs.has(accentDir)) { fs.mkdirSync(accentDir, { recursive: true }); ensuredDirs.add(accentDir); }
  const filePath = path.join(accentDir, `${word.replace(/[^a-z0-9'-]+/g, '_')}.youdao.mp3`);
  if (existingAudio.has(filePath) || fs.existsSync(filePath)) { existingAudio.add(filePath); return filePath; }
  const lockKey = `${accent}:${word}`;
  if (audioInFlight.has(lockKey)) return audioInFlight.get(lockKey)!;
  const task = (async () => {
    if (Date.now() < (youdaoSkipUntil.get(lockKey) || 0)) return null;
    try {
      const buf = await fetchYoudaoVoice(word, accent);
      if (!buf) { youdaoSkipUntil.set(lockKey, Date.now() + YOUDAO_SKIP_MS); return null; }
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, buf); fs.renameSync(tmp, filePath);
      youdaoSkipUntil.delete(lockKey); existingAudio.add(filePath);
      return filePath;
    } catch { youdaoSkipUntil.set(lockKey, Date.now() + YOUDAO_SKIP_MS); return null; }
    finally { audioInFlight.delete(lockKey); }
  })();
  audioInFlight.set(lockKey, task);
  return task;
}
