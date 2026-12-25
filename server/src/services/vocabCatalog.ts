import { onVideosChanged, queryAll } from '../db/connection';
import { TranscriptItem, VocabItem } from '../types';

export interface CatalogWord {
  key: string;
  word: string;
  isPhrase: boolean;
  type: string;
  meaning: string;
  phonetic: string;
  exampleEn: string;
  exampleCn: string;
  episode: number;
  videoId: string;
  dbVideoId: number;
  subIndex: number;
  episodeCount: number;
  minLevel: number;
  maxLevel: number;
  dbVideoIds: number[];
}

export interface DeckDefinition {
  id: 'recurring' | 'phrases' | 'level_12' | 'level_34' | 'learned';
  title: string;
  subtitle: string;
  tag: string;
}

export const DECK_DEFINITIONS: DeckDefinition[] = [
  { id: 'recurring', title: '高频复现核心词', subtitle: '跨 2 集以上反复出现的母语高频表达，性价比最高', tag: '推荐首选' },
  { id: 'phrases', title: '地道短语与动词词组', subtitle: '占全库 55% 的口语习语与搭配，告别中式逐词翻译', tag: '口语提分' },
  { id: 'learned', title: '已学课程巩固词', subtitle: '自动汇总你看过与学过视频里的重点词，温故知新', tag: '个人定制' },
  { id: 'level_12', title: '日常实用词库（Lv.1–2）', subtitle: '生活、职场与高频交流场景实用词汇', tag: '入门进阶' },
  { id: 'level_34', title: '深度思辨词库（Lv.3–4）', subtitle: '科技访谈、演讲与深度讨论高阶表达', tag: '高阶突破' },
];

interface VocabCatalogState {
  all: CatalogWord[];
  byKey: Map<string, CatalogWord>;
  decks: Record<'recurring' | 'phrases' | 'level_12' | 'level_34', CatalogWord[]>;
  hotExpressions: CatalogWord[];
}

let catalogCache: VocabCatalogState | null = null;
onVideosChanged(() => { catalogCache = null; });

function parseArr<T>(raw?: string): T[] {
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
}

function normType(raw?: string, isPhrase?: boolean): string {
  const t = String(raw || '').trim().toLowerCase();
  if (!t) return isPhrase ? '短语' : '词汇';
  if (t.includes('phrasal')) return '动词词组';
  if (t.includes('idiom')) return '习语';
  if (t.includes('phrase') || t.includes('collocation')) return '短语';
  if (t === 'n.' || t === 'noun') return 'n.';
  if (t === 'v.' || t === 'verb') return 'v.';
  if (t === 'adj.' || t === 'adjective') return 'adj.';
  if (t === 'adv.' || t === 'adverb') return 'adv.';
  return t.slice(0, 12);
}

function findSentenceMatch(tr: TranscriptItem[], wordLower: string): { sub: TranscriptItem; idx: number } | null {
  for (let i = 0; i < tr.length; i++) {
    const en = String(tr[i]?.text || '').toLowerCase();
    if (en.includes(wordLower)) return { sub: tr[i], idx: i };
  }
  return null;
}

export function getVocabCatalog(): VocabCatalogState {
  if (catalogCache) return catalogCache;
  const rows = queryAll(
    'SELECT id, episode, original_id, level, vocab, transcript FROM videos ORDER BY episode DESC'
  ) as { id: number; episode: number; original_id?: string; level?: string; vocab?: string; transcript?: string }[];

  const map = new Map<string, CatalogWord & { epSet: Set<number>; dbIdSet: Set<number> }>();
  for (const row of rows) {
    const vocabList = parseArr<VocabItem>(row.vocab);
    if (!vocabList.length) continue;
    const trList = parseArr<TranscriptItem>(row.transcript);
    const lv = Number(row.level) || 2;
    const extId = row.original_id || String(row.id);
    const dbId = Number(row.id);

    for (const item of vocabList) {
      const raw = item as Record<string, any>;
      const word = String(raw?.word || '').trim();
      if (!word || word.length > 64) continue;
      const key = word.toLowerCase();
      const isPhrase = /\s+/.test(word);
      const meaning = String(raw.meaning || raw.definition || raw.translation || '').trim();
      const phonetic = String(raw.phonetic || raw.ipa_us || raw.ipa_uk || '').trim();
      const hit = findSentenceMatch(trList, key);
      const exEn = String(raw.example || raw.example_en || hit?.sub?.text || '').trim();
      const exCn = String(raw.example_cn || raw.example_zh || hit?.sub?.cn || '').trim();
      const subIdx = hit ? hit.idx : 0;

      const prev = map.get(key);
      if (!prev) {
        map.set(key, {
          key, word, isPhrase, type: normType(item.type, isPhrase),
          meaning, phonetic, exampleEn: exEn, exampleCn: exCn,
          episode: row.episode, videoId: extId, dbVideoId: dbId, subIndex: subIdx,
          episodeCount: 1, minLevel: lv, maxLevel: lv,
          dbVideoIds: [dbId], epSet: new Set([row.episode]), dbIdSet: new Set([dbId]),
        });
      } else {
        prev.epSet.add(row.episode);
        prev.dbIdSet.add(dbId);
        prev.episodeCount = prev.epSet.size;
        if (lv < prev.minLevel) prev.minLevel = lv;
        if (lv > prev.maxLevel) prev.maxLevel = lv;
        if (!prev.meaning && meaning) prev.meaning = meaning;
        if (!prev.phonetic && phonetic) prev.phonetic = phonetic;
        if (!prev.exampleEn && exEn) { prev.exampleEn = exEn; prev.exampleCn = exCn; prev.episode = row.episode; prev.videoId = extId; prev.dbVideoId = dbId; prev.subIndex = subIdx; }
      }
    }
  }

  const all: CatalogWord[] = [];
  const byKey = new Map<string, CatalogWord>();
  for (const item of map.values()) {
    const clean: CatalogWord = {
      key: item.key, word: item.word, isPhrase: item.isPhrase, type: item.type,
      meaning: item.meaning, phonetic: item.phonetic, exampleEn: item.exampleEn, exampleCn: item.exampleCn,
      episode: item.episode, videoId: item.videoId, dbVideoId: item.dbVideoId, subIndex: item.subIndex,
      episodeCount: item.episodeCount, minLevel: item.minLevel, maxLevel: item.maxLevel,
      dbVideoIds: Array.from(item.dbIdSet),
    };
    all.push(clean);
    byKey.set(clean.key, clean);
  }

  all.sort((a, b) => b.episodeCount - a.episodeCount || b.episode - a.episode);
  const recurring = all.filter((w) => w.episodeCount >= 2);
  const phrases = all.filter((w) => w.isPhrase);
  const level_12 = all.filter((w) => w.minLevel <= 2);
  const level_34 = all.filter((w) => w.maxLevel >= 3);
  const hotExpressions = all.filter((w) => w.episodeCount >= 2 && w.meaning).slice(0, 60);

  catalogCache = { all, byKey, decks: { recurring, phrases, level_12, level_34 }, hotExpressions };
  return catalogCache;
}

export function getDeckWords(deckId: string, learnedDbVideoIds?: Set<number>): CatalogWord[] {
  const cat = getVocabCatalog();
  if (deckId === 'learned') {
    if (!learnedDbVideoIds || learnedDbVideoIds.size === 0) return [];
    return cat.all.filter((w) => w.dbVideoIds.some((id) => learnedDbVideoIds.has(id)));
  }
  if (deckId === 'recurring' || deckId === 'phrases' || deckId === 'level_12' || deckId === 'level_34') {
    return cat.decks[deckId];
  }
  return cat.decks.recurring;
}

export function pickDistractorMeanings(pool: CatalogWord[], target: CatalogWord, count = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>([target.meaning.trim()]);
  if (!pool.length) return out;
  let hash = 0;
  for (let i = 0; i < target.key.length; i++) hash = ((hash << 5) - hash + target.key.charCodeAt(i)) | 0;
  const start = Math.abs(hash) % pool.length;
  const step = Math.max(1, Math.floor(pool.length / 29));
  for (let i = 0; i < pool.length && out.length < count; i++) {
    const cand = pool[(start + i * step) % pool.length];
    if (!cand || cand.key === target.key) continue;
    const m = cand.meaning.trim();
    if (!m || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}
