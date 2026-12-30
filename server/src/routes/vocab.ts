import { Router, Request, Response } from 'express';
import { queryAll, queryOne, run } from '../db/connection';
import { authMiddleware } from '../middleware/auth';
import { AuthRequest } from '../types';
import { getCachedClipStats, getCachedVocabOccurrences, getDatabaseVideoId, getHotExpressionsPayload, sendCachedPayload } from '../services/videoCache';
import {
  CatalogWord,
  DECK_DEFINITIONS,
  DECK_MASK,
  getDeckWords,
  getVocabCatalog,
  pickDistractorMeanings,
} from '../services/vocabCatalog';

const router = Router();
router.use(authMiddleware);

interface ReviewRow {
  item_id: string;
  familiarity_level: number;
  next_review_at: string | null;
  review_count: number;
  updated_at: string | null;
}

function getUserVocabStateMap(userId: number): Map<string, ReviewRow> {
  const rows = queryAll(
    "SELECT item_id, familiarity_level, next_review_at, review_count, updated_at FROM review_states WHERE user_id = ? AND item_type IN ('vocab', 'word')",
    [userId]
  ) as ReviewRow[];
  const map = new Map<string, ReviewRow>();
  for (const r of rows) {
    const key = String(r.item_id || '').trim().replace(/^v:/i, '').toLowerCase();
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || Number(r.familiarity_level) > Number(prev.familiarity_level)) map.set(key, r);
  }
  return map;
}

function getUserLearnedDbVideoIds(userId: number): Set<number> {
  const rows = queryAll('SELECT video_id FROM user_progress WHERE user_id = ?', [userId]) as { video_id: number }[];
  return new Set(rows.map((r) => Number(r.video_id)));
}

function nowUtcStr() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function isDueState(st: ReviewRow | undefined, nowStr: string): boolean {
  if (!st) return false;
  if (Number(st.familiarity_level) >= 5) return false;
  return !st.next_review_at || st.next_review_at <= nowStr;
}

function serializeWord(w: CatalogWord, st?: ReviewRow, nowStr?: string, withClipStats = false) {
  const lv = st ? Number(st.familiarity_level || 0) : -1;
  const clipStats = withClipStats ? getCachedClipStats(w.word) : null;
  return {
    word: w.word, is_phrase: w.isPhrase, type: w.type, meaning: w.meaning, phonetic: w.phonetic,
    example_en: w.exampleEn, example_cn: w.exampleCn,
    episode: w.episode, video_id: w.videoId, sub_index: w.subIndex, episode_count: w.episodeCount,
    ...(clipStats ? { clip_episode_count: clipStats.clipEpisodeCount, clip_count: clipStats.clipCount } : {}),
    familiarity_level: lv,
    review_count: st ? Number(st.review_count || 0) : 0,
    next_review_at: st?.next_review_at || null,
    is_due: nowStr ? isDueState(st, nowStr) : false,
  };
}

router.get('/occurrences', (req: Request, res: Response) => {
  const { word, exclude_video_id } = req.query;
  if (!word || typeof word !== 'string') return res.status(400).json({ success: false, message: 'word 参数不能为空' });
  const excludeId = typeof exclude_video_id === 'string' && exclude_video_id ? exclude_video_id : undefined;
  res.json({ success: true, data: getCachedVocabOccurrences(word, excludeId) });
});

router.get('/hot-expressions', (req: Request, res: Response) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 48, 6), 60);
  sendCachedPayload(req, res, getHotExpressionsPayload(limit));
});

router.get('/decks', (req: AuthRequest, res: Response) => {
  const uid = req.user!.id;
  const cat = getVocabCatalog();
  const stateMap = getUserVocabStateMap(uid);
  const learnedSet = getUserLearnedDbVideoIds(uid);
  const nowStr = nowUtcStr();

  const todayRow = queryOne(
    "SELECT COUNT(*) AS cnt FROM review_logs WHERE user_id = ? AND item_type IN ('vocab', 'word') AND date(created_at, 'localtime') = date('now', 'localtime')",
    [uid]
  ) as { cnt?: number } | undefined;

  const stats: Record<string, { learned: number; mastered: number; due: number }> = {
    recurring: { learned: 0, mastered: 0, due: 0 },
    phrases: { learned: 0, mastered: 0, due: 0 },
    level_12: { learned: 0, mastered: 0, due: 0 },
    level_34: { learned: 0, mastered: 0, due: 0 },
    learned: { learned: 0, mastered: 0, due: 0 },
  };
  let totalMastered = 0, totalLearned = 0;

  for (const [key, st] of stateMap) {
    const w = cat.byKey.get(key);
    if (!w) continue;
    const isMastered = Number(st.familiarity_level) >= 3 ? 1 : 0;
    const isDue = isDueState(st, nowStr) ? 1 : 0;
    totalLearned++;
    totalMastered += isMastered;
    if (w.deckMask & DECK_MASK.recurring) { stats.recurring.learned++; stats.recurring.mastered += isMastered; stats.recurring.due += isDue; }
    if (w.deckMask & DECK_MASK.phrases) { stats.phrases.learned++; stats.phrases.mastered += isMastered; stats.phrases.due += isDue; }
    if (w.deckMask & DECK_MASK.level_12) { stats.level_12.learned++; stats.level_12.mastered += isMastered; stats.level_12.due += isDue; }
    if (w.deckMask & DECK_MASK.level_34) { stats.level_34.learned++; stats.level_34.mastered += isMastered; stats.level_34.due += isDue; }
  }

  let learnedTotal = 0;
  if (learnedSet.size > 0) {
    for (const w of cat.all) {
      if (!w.dbVideoIds.some((id) => learnedSet.has(id))) continue;
      learnedTotal++;
      const st = stateMap.get(w.key);
      if (!st) continue;
      stats.learned.learned++;
      if (Number(st.familiarity_level) >= 3) stats.learned.mastered++;
      if (isDueState(st, nowStr)) stats.learned.due++;
    }
  }

  const decks = DECK_DEFINITIONS.map((def) => ({
    ...def,
    total: def.id === 'learned' ? learnedTotal : cat.decks[def.id].length,
    ...stats[def.id],
  }));

  res.json({
    success: true,
    data: {
      summary: {
        total_words: cat.all.length,
        total_phrases: cat.decks.phrases.length,
        total_learned: totalLearned,
        total_mastered: totalMastered,
        today_reviewed: Number(todayRow?.cnt || 0),
      },
      decks,
    },
  });
});

router.get('/decks/:deckId/words', (req: AuthRequest, res: Response) => {
  const uid = req.user!.id;
  const deckId = String(req.params.deckId || 'recurring');
  const filter = String(req.query.filter || 'all');
  const q = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 30, 10), 60);

  const learnedSet = deckId === 'learned' ? getUserLearnedDbVideoIds(uid) : undefined;
  const stateMap = getUserVocabStateMap(uid);
  const nowStr = nowUtcStr();
  let words = getDeckWords(deckId, learnedSet);

  if (q) words = words.filter((w) => w.key.includes(q) || w.meaning.toLowerCase().includes(q));
  if (filter === 'unseen') words = words.filter((w) => !stateMap.has(w.key));
  else if (filter === 'learning') words = words.filter((w) => { const st = stateMap.get(w.key); return st !== undefined && Number(st.familiarity_level) < 3; });
  else if (filter === 'mastered') words = words.filter((w) => { const st = stateMap.get(w.key); return st !== undefined && Number(st.familiarity_level) >= 3; });
  else if (filter === 'due') words = words.filter((w) => isDueState(stateMap.get(w.key), nowStr));

  const total = words.length;
  const slice = words.slice((page - 1) * pageSize, page * pageSize).map((w) => serializeWord(w, stateMap.get(w.key), nowStr, true));
  res.json({ success: true, data: { deck_id: deckId, total, page, page_size: pageSize, items: slice } });
});

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

router.get('/decks/:deckId/session', (req: AuthRequest, res: Response) => {
  const uid = req.user!.id;
  const deckId = String(req.params.deckId || 'recurring');
  const newLimit = Math.min(Math.max(Number(req.query.newLimit) || 15, 5), 40);
  const reviewLimit = Math.min(Math.max(Number(req.query.reviewLimit) || 20, 5), 50);
  const rawOrder = String(req.query.order || 'freq');
  const order: 'freq' | 'random' | 'episode' = rawOrder === 'random' || rawOrder === 'episode' ? rawOrder : 'freq';

  const cat = getVocabCatalog();
  const learnedSet = deckId === 'learned' ? getUserLearnedDbVideoIds(uid) : undefined;
  const stateMap = getUserVocabStateMap(uid);
  const nowStr = nowUtcStr();
  const baseWords = getDeckWords(deckId, learnedSet);

  const duePool: CatalogWord[] = [];
  const newPool: CatalogWord[] = [];
  for (const w of baseWords) {
    const st = stateMap.get(w.key);
    if (!st) newPool.push(w);
    else if (isDueState(st, nowStr)) duePool.push(w);
  }

  if (order === 'random') {
    shuffleInPlace(duePool);
    shuffleInPlace(newPool);
  } else if (order === 'episode') {
    const byEpisode = (a: CatalogWord, b: CatalogWord) => b.episode - a.episode || a.subIndex - b.subIndex;
    duePool.sort(byEpisode);
    newPool.sort(byEpisode);
  }

  const dueList = duePool.slice(0, reviewLimit);
  const newList = newPool.slice(0, newLimit);

  const queue = [...dueList, ...newList].map((w) => {
    const st = stateMap.get(w.key);
    return {
      ...serializeWord(w, st, nowStr, true),
      kind: st ? 'review' : 'new',
      distractors: pickDistractorMeanings(cat.all, w, 3),
    };
  });

  res.json({
    success: true,
    data: {
      deck_id: deckId,
      order,
      due_count: dueList.length,
      new_count: newList.length,
      total: queue.length,
      items: queue,
    },
  });
});

router.post('/review', (req: AuthRequest, res: Response) => {
  const uid = req.user!.id;
  const rawWord = String(req.body?.word || '').trim();
  const action = String(req.body?.action || 'known'); // 'known' | 'fuzzy' | 'forgot' | 'mastered'
  const mode = req.body?.mode === 'mcq' ? 'mcq' : 'recall';
  if (!rawWord) return res.status(400).json({ success: false, message: 'word 不能为空' });

  const itemId = rawWord.toLowerCase();
  const rawVid = req.body?.video_id;
  const dbVid = rawVid ? getDatabaseVideoId(rawVid) : null;

  const existing = queryOne(
    "SELECT id, familiarity_level, review_count, updated_at FROM review_states WHERE user_id = ? AND item_type = 'vocab' AND lower(item_id) = ?",
    [uid, itemId]
  ) as { id: number; familiarity_level: number; review_count: number; updated_at: string | null } | undefined;

  const curLevel = Number(existing?.familiarity_level || 0);
  const intervalsDays = [0, 1, 3, 7, 15, 30];
  let nextLevel = curLevel;
  let addMs = 0;
  let cappedReason: 'mcq_cap' | 'same_day' | null = null;

  const lastMs = existing?.updated_at ? Date.parse(existing.updated_at.replace(' ', 'T') + 'Z') : 0;
  const withinCooldown = Boolean(existing && curLevel >= 1 && lastMs > 0 && (Date.now() - lastMs) < 12 * 3600 * 1000);

  if (action === 'mastered') {
    nextLevel = 5;
    addMs = 90 * 86400000;
  } else if (action === 'known') {
    if (withinCooldown) {
      nextLevel = curLevel;
      cappedReason = 'same_day';
    } else if (mode === 'mcq') {
      nextLevel = curLevel >= 2 ? curLevel : Math.min(2, curLevel + 1);
      if (curLevel >= 2) cappedReason = 'mcq_cap';
    } else {
      nextLevel = Math.min(5, curLevel + 1);
    }
    addMs = (intervalsDays[Math.max(1, nextLevel)] || 30) * 86400000;
  } else if (action === 'fuzzy') {
    nextLevel = Math.max(1, curLevel);
    addMs = 1 * 86400000;
  } else {
    nextLevel = 0;
    addMs = 10 * 60 * 1000; // 10 minutes
  }

  const nextAt = new Date(Date.now() + addMs).toISOString().replace('T', ' ').slice(0, 19);
  const nextCount = Number(existing?.review_count || 0) + 1;
  const stateId = existing
    ? (run("UPDATE review_states SET video_id = COALESCE(?, video_id), familiarity_level = ?, next_review_at = ?, review_count = ?, updated_at = datetime('now') WHERE id = ?", [dbVid, nextLevel, nextAt, nextCount, existing.id]), existing.id)
    : run("INSERT INTO review_states (user_id, video_id, item_type, item_id, familiarity_level, next_review_at, review_count) VALUES (?, ?, 'vocab', ?, ?, ?, 1)", [uid, dbVid, itemId, nextLevel, nextAt]).lastInsertRowid;

  const logAction = action === 'forgot' ? 'unknown' : 'known';
  run("INSERT INTO review_logs (user_id, video_id, item_type, item_id, action) VALUES (?, ?, 'vocab', ?, ?)", [uid, dbVid, itemId, logAction]);

  res.json({
    success: true,
    data: {
      id: stateId, word: rawWord, familiarity_level: nextLevel, next_review_at: nextAt, review_count: nextCount,
      level_upgraded: nextLevel > curLevel, capped_reason: cappedReason,
    },
  });
});

export default router;
