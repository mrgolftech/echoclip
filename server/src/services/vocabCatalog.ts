import { onVideosChanged } from '../db/connection';
import { VocabItem } from '../types';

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
  deckMask: number;
  dbVideoIds: number[];
}

export interface ParsedCorpusItem {
  dbId: number;
  episode: number;
  videoId: string;
  level: number;
  blob: string;
  subtitles: { sub_index: number; en_text: string; cn_text: string; en_lower: string }[];
  vocab: VocabItem[];
}

export interface DeckDefinition {
  id: 'recurring' | 'phrases' | 'level_12' | 'level_34' | 'learned';
  title: string;
  subtitle: string;
  tag: string;
}

export const DECK_MASK = { recurring: 1, phrases: 2, level_12: 4, level_34: 8 } as const;

export const DECK_DEFINITIONS: DeckDefinition[] = [
  { id: 'recurring', title: '高频复现核心词', subtitle: '跨 2 集以上反复出现的母语高频表达，性价比最高', tag: '推荐首选' },
  { id: 'phrases', title: '地道短语与动词词组', subtitle: '占全库 55% 的口语习语与搭配，告别中式逐词翻译', tag: '口语提分' },
  { id: 'learned', title: '已学课程巩固词', subtitle: '自动汇总你看过与学过视频里的重点词，温故知新', tag: '个人定制' },
  { id: 'level_12', title: '日常实用词库（Lv.1–2）', subtitle: '生活、职场与高频交流场景实用词汇', tag: '入门进阶' },
  { id: 'level_34', title: '深度思辨词库（Lv.3–4）', subtitle: '科技访谈、演讲与深度讨论高阶表达', tag: '高阶突破' },
];

export interface VocabCatalogState {
  all: CatalogWord[];
  byKey: Map<string, CatalogWord>;
  decks: Record<'recurring' | 'phrases' | 'level_12' | 'level_34', CatalogWord[]>;
  hotExpressions: CatalogWord[];
}

let catalogCache: VocabCatalogState | null = null;
let corpusProvider: (() => ParsedCorpusItem[]) | null = null;
onVideosChanged(() => { catalogCache = null; });

export function registerCorpusProvider(fn: () => ParsedCorpusItem[]) {
  corpusProvider = fn;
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

function findSubMatch(item: ParsedCorpusItem, key: string) {
  if (item.blob.indexOf(key) === -1) return null;
  for (const s of item.subtitles) if (s.en_lower.indexOf(key) !== -1) return s;
  return null;
}

export function getVocabCatalog(): VocabCatalogState {
  if (catalogCache) return catalogCache;
  const corpus = corpusProvider ? corpusProvider() : [];
  const map = new Map<string, CatalogWord & { epSet: Set<number>; dbIdSet: Set<number> }>();

  for (const row of corpus) {
    if (!row.vocab.length) continue;
    for (const item of row.vocab) {
      const raw = item as Record<string, any>;
      const word = String(raw?.word || '').trim();
      if (!word || word.length > 64) continue;
      const key = word.toLowerCase();
      const isPhrase = /\s+/.test(word);
      const meaning = String(raw.meaning || raw.definition || raw.translation || '').trim();
      const phonetic = String(raw.phonetic || raw.ipa_us || raw.ipa_uk || '').trim();
      const prev = map.get(key);
      if (!prev) {
        const hit = findSubMatch(row, key);
        map.set(key, {
          key, word, isPhrase, type: normType(item.type, isPhrase),
          meaning, phonetic,
          exampleEn: String(raw.example || raw.example_en || hit?.en_text || '').trim(),
          exampleCn: String(raw.example_cn || raw.example_zh || hit?.cn_text || '').trim(),
          episode: row.episode, videoId: row.videoId, dbVideoId: row.dbId, subIndex: hit ? hit.sub_index : 0,
          episodeCount: 1, minLevel: row.level, maxLevel: row.level, deckMask: 0,
          dbVideoIds: [row.dbId], epSet: new Set([row.episode]), dbIdSet: new Set([row.dbId]),
        });
      } else {
        prev.epSet.add(row.episode);
        prev.dbIdSet.add(row.dbId);
        prev.episodeCount = prev.epSet.size;
        if (row.level < prev.minLevel) prev.minLevel = row.level;
        if (row.level > prev.maxLevel) prev.maxLevel = row.level;
        if (!prev.meaning && meaning) prev.meaning = meaning;
        if (!prev.phonetic && phonetic) prev.phonetic = phonetic;
        if (!prev.exampleEn) {
          const hit = findSubMatch(row, key);
          const exEn = String(raw.example || raw.example_en || hit?.en_text || '').trim();
          if (exEn) {
            prev.exampleEn = exEn;
            prev.exampleCn = String(raw.example_cn || raw.example_zh || hit?.cn_text || '').trim();
            prev.episode = row.episode; prev.videoId = row.videoId; prev.dbVideoId = row.dbId; prev.subIndex = hit ? hit.sub_index : 0;
          }
        }
      }
    }
  }

  const all: CatalogWord[] = [];
  const byKey = new Map<string, CatalogWord>();
  const recurring: CatalogWord[] = [], phrases: CatalogWord[] = [], level_12: CatalogWord[] = [], level_34: CatalogWord[] = [];
  for (const item of map.values()) {
    const mask = (item.episodeCount >= 2 ? DECK_MASK.recurring : 0)
      | (item.isPhrase ? DECK_MASK.phrases : 0)
      | (item.minLevel <= 2 ? DECK_MASK.level_12 : 0)
      | (item.maxLevel >= 3 ? DECK_MASK.level_34 : 0);
    const clean: CatalogWord = {
      key: item.key, word: item.word, isPhrase: item.isPhrase, type: item.type,
      meaning: item.meaning, phonetic: item.phonetic, exampleEn: item.exampleEn, exampleCn: item.exampleCn,
      episode: item.episode, videoId: item.videoId, dbVideoId: item.dbVideoId, subIndex: item.subIndex,
      episodeCount: item.episodeCount, minLevel: item.minLevel, maxLevel: item.maxLevel, deckMask: mask,
      dbVideoIds: Array.from(item.dbIdSet),
    };
    all.push(clean);
    byKey.set(clean.key, clean);
  }

  all.sort((a, b) => b.episodeCount - a.episodeCount || b.episode - a.episode);
  for (const w of all) {
    if (w.deckMask & DECK_MASK.recurring) recurring.push(w);
    if (w.deckMask & DECK_MASK.phrases) phrases.push(w);
    if (w.deckMask & DECK_MASK.level_12) level_12.push(w);
    if (w.deckMask & DECK_MASK.level_34) level_34.push(w);
  }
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
