import { Router, Response } from 'express';
import { queryAll, queryOne, run } from '../db/connection';
import { authMiddleware, AuthRequest, invalidateAuthCache } from '../middleware/auth';
import { resolveVideoDatabaseId } from '../db/videos';
import { enrichUserItem, getTotalVideoCount, getVideoSummaryByDbId } from '../services/videoCache';

const router = Router();
router.use(authMiddleware);

const ownNb = (id: string, uid: number) => queryOne('SELECT * FROM notebooks WHERE id = ? AND user_id = ?', [id, uid]);
const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtLocal = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// ============ Progress ============
router.get('/progress', (req: AuthRequest, res: Response) => {
  const rows = queryAll(
    'SELECT id, video_id AS db_video_id, item_type, item_id, last_sentence, completed, updated_at FROM user_progress WHERE user_id = ? ORDER BY updated_at DESC',
    [req.user!.id]
  );
  const data = rows.map((r) => {
    const v = getVideoSummaryByDbId(Number(r.db_video_id));
    return {
      id: r.id, item_type: r.item_type, item_id: r.item_id, last_sentence: r.last_sentence,
      completed: r.completed, updated_at: r.updated_at,
      video_id: v?.id ?? String(r.db_video_id), episode: v?.episode ?? null, title: v?.title ?? null,
    };
  });
  res.json({ success: true, data, total_videos: getTotalVideoCount() });
});

router.post('/progress', (req: AuthRequest, res: Response) => {
  const { video_id, item_type = 'video', item_id, last_sentence, completed } = req.body;
  if (!video_id) return res.status(400).json({ success: false, message: 'video_id 不能为空' });
  const dbVid = resolveVideoDatabaseId(video_id);
  if (!dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  const uid = req.user!.id;
  const existing = queryOne('SELECT id, last_sentence, completed FROM user_progress WHERE user_id = ? AND video_id = ?', [uid, dbVid]);
  const nextSentence = last_sentence !== undefined && last_sentence !== null ? Number(last_sentence) || 0 : (existing?.last_sentence || 0);
  const hasComp = typeof completed === 'boolean' || completed === 0 || completed === 1;
  const nextCompleted = hasComp ? (completed ? 1 : 0) : (existing?.completed ? 1 : 0);
  const itemIdVal = item_id || String(video_id);
  let progressId: number;
  if (existing) {
    progressId = existing.id;
    run("UPDATE user_progress SET item_type = ?, item_id = ?, last_sentence = ?, completed = ?, updated_at = datetime('now') WHERE user_id = ? AND video_id = ?",
      [item_type, itemIdVal, nextSentence, nextCompleted, uid, dbVid]);
  } else {
    progressId = run('INSERT INTO user_progress (user_id, video_id, item_type, item_id, last_sentence, completed) VALUES (?, ?, ?, ?, ?, ?)',
      [uid, dbVid, item_type, itemIdVal, nextSentence, nextCompleted]).lastInsertRowid;
  }
  res.json({ success: true, data: { id: progressId, completed: nextCompleted, last_sentence: nextSentence }, message: '进度已保存' });
});

router.delete('/progress/:id', (req: AuthRequest, res: Response) => {
  const r = run('DELETE FROM user_progress WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
  if (!r.changes) return res.status(404).json({ success: false, message: '学习标记不存在' });
  res.json({ success: true, message: '已取消学习标记' });
});

router.get('/recent-learning', (req: AuthRequest, res: Response) => {
  const rows = queryAll(
    'SELECT id, video_id AS db_video_id, item_type, item_id, last_sentence, completed, updated_at FROM user_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20',
    [req.user!.id]
  );
  const data = rows.map((r) => {
    const v = getVideoSummaryByDbId(Number(r.db_video_id));
    return v ? { ...r, video_id: v.id, title: v.title, cover: v.cover, duration: v.duration, episode: v.episode } : null;
  }).filter(Boolean);
  res.json({ success: true, data });
});

// ============ Favorites ============
router.get('/favorites', (req: AuthRequest, res: Response) => {
  const rows = queryAll(
    'SELECT id, video_id AS db_video_id, item_type, item_id, created_at FROM favorites WHERE user_id = ? ORDER BY created_at DESC',
    [req.user!.id]
  );
  const data = rows.map((r) => {
    const extra = enrichUserItem(Number(r.db_video_id) || null, r.item_type, r.item_id);
    return {
      id: r.id, item_type: r.item_type, item_id: r.item_id, created_at: r.created_at,
      ...(extra || { video_id: r.db_video_id ? String(r.db_video_id) : null }),
    };
  });
  res.json({ success: true, data });
});

router.post('/favorites', (req: AuthRequest, res: Response) => {
  const { video_id, item_type = 'video', item_id } = req.body;
  if (!video_id) return res.status(400).json({ success: false, message: 'video_id 不能为空' });
  const dbVid = resolveVideoDatabaseId(video_id);
  if (!dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  const itemVal = item_id || null;
  if (queryOne('SELECT id FROM favorites WHERE user_id = ? AND video_id = ? AND item_type = ? AND (item_id = ? OR (item_id IS NULL AND ? IS NULL))',
    [req.user!.id, dbVid, item_type, itemVal, itemVal])) {
    return res.status(409).json({ success: false, message: '已收藏' });
  }
  const r = run('INSERT INTO favorites (user_id, video_id, item_type, item_id) VALUES (?, ?, ?, ?)', [req.user!.id, dbVid, item_type, itemVal]);
  res.json({ success: true, data: { id: r.lastInsertRowid }, message: '收藏成功' });
});

router.delete('/favorites/:id', (req: AuthRequest, res: Response) => {
  const r = run('DELETE FROM favorites WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
  if (!r.changes) return res.status(404).json({ success: false, message: '收藏不存在' });
  res.json({ success: true, message: '已取消收藏' });
});

// ============ Notebooks ============
router.get('/notebooks', (req: AuthRequest, res: Response) => {
  const data = queryAll(
    `SELECT n.*, COUNT(ni.id) AS item_count,
            COALESCE(SUM(CASE WHEN ni.item_type = 'sentence' THEN 1 ELSE 0 END), 0) AS sentence_count,
            COALESCE(SUM(CASE WHEN ni.item_type IN ('vocab', 'word') THEN 1 ELSE 0 END), 0) AS vocab_count,
            COALESCE(SUM(CASE WHEN ni.item_type = 'sentence' AND NOT EXISTS (
              SELECT 1 FROM review_states rs WHERE rs.user_id = n.user_id AND rs.item_type = 'sentence' AND rs.item_id = ni.item_id
                AND rs.next_review_at IS NOT NULL AND rs.next_review_at > datetime('now')
            ) THEN 1 ELSE 0 END), 0) AS due_sentence_count,
            COALESCE(SUM(CASE WHEN ni.item_type IN ('vocab', 'word') AND NOT EXISTS (
              SELECT 1 FROM review_states rs WHERE rs.user_id = n.user_id AND rs.item_type IN ('vocab', 'word') AND rs.item_id = ni.item_id
                AND rs.next_review_at IS NOT NULL AND rs.next_review_at > datetime('now')
            ) THEN 1 ELSE 0 END), 0) AS due_vocab_count
     FROM notebooks n LEFT JOIN notebook_items ni ON ni.notebook_id = n.id
     WHERE n.user_id = ? GROUP BY n.id ORDER BY n.created_at DESC`,
    [req.user!.id]
  );
  res.json({ success: true, data });
});

router.post('/notebooks', (req: AuthRequest, res: Response) => {
  const { name, color } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) return res.status(400).json({ success: false, message: '笔记本名称不能为空' });
  const r = run('INSERT INTO notebooks (user_id, name, color) VALUES (?, ?, ?)', [req.user!.id, name.trim(), color || null]);
  res.json({ success: true, data: { id: r.lastInsertRowid, name: name.trim(), color: color || null }, message: '笔记本创建成功' });
});

router.put('/notebooks/:id', (req: AuthRequest, res: Response) => {
  const { name, color } = req.body;
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) return res.status(400).json({ success: false, message: '笔记本名称不能为空' });
  const nb = ownNb(req.params.id, req.user!.id);
  if (!nb) return res.status(404).json({ success: false, message: '笔记本不存在' });
  run('UPDATE notebooks SET name = ?, color = ? WHERE id = ? AND user_id = ?', [name?.trim() || nb.name, color ?? nb.color ?? null, req.params.id, req.user!.id]);
  res.json({ success: true, message: '笔记本已更新' });
});

router.delete('/notebooks/:id', (req: AuthRequest, res: Response) => {
  if (!ownNb(req.params.id, req.user!.id)) return res.status(404).json({ success: false, message: '笔记本不存在' });
  run('DELETE FROM notebook_items WHERE notebook_id = ?', [req.params.id]);
  const r = run('DELETE FROM notebooks WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
  if (!r.changes) return res.status(409).json({ success: false, message: '笔记本删除失败' });
  res.json({ success: true, message: '笔记本已删除' });
});

router.get('/notebooks/:id/items', (req: AuthRequest, res: Response) => {
  if (!ownNb(req.params.id, req.user!.id)) return res.status(404).json({ success: false, message: '笔记本不存在' });
  const rows = queryAll(
    'SELECT id, notebook_id, item_type, item_id, video_id AS db_video_id, created_at FROM notebook_items WHERE notebook_id = ? ORDER BY created_at DESC',
    [req.params.id]
  );
  const data = rows.map((r) => {
    const extra = enrichUserItem(Number(r.db_video_id) || null, r.item_type, r.item_id);
    return {
      id: r.id, notebook_id: r.notebook_id, item_type: r.item_type, item_id: r.item_id, created_at: r.created_at,
      ...(extra || { video_id: r.db_video_id ? String(r.db_video_id) : null }),
    };
  });
  res.json({ success: true, data });
});

router.post('/notebooks/:id/items', (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { item_type, item_id, video_id } = req.body;
  if (!ownNb(id, req.user!.id)) return res.status(404).json({ success: false, message: '笔记本不存在' });
  if (!item_type || !item_id) return res.status(400).json({ success: false, message: 'item_type 和 item_id 不能为空' });
  const dbVid = video_id ? resolveVideoDatabaseId(video_id) : null;
  if (video_id && !dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  if (queryOne('SELECT id FROM notebook_items WHERE notebook_id = ? AND item_type = ? AND item_id = ?', [id, item_type, item_id])) {
    return res.status(409).json({ success: false, message: '条目已在笔记本中' });
  }
  const r = run('INSERT INTO notebook_items (notebook_id, item_type, item_id, video_id) VALUES (?, ?, ?, ?)', [id, item_type, item_id, dbVid]);
  res.json({ success: true, data: { id: r.lastInsertRowid }, message: '已添加到笔记本' });
});

router.delete('/notebooks/:notebookId/items/:itemId', (req: AuthRequest, res: Response) => {
  const { notebookId, itemId } = req.params;
  if (!ownNb(notebookId, req.user!.id)) return res.status(404).json({ success: false, message: '笔记本不存在' });
  const r = run('DELETE FROM notebook_items WHERE id = ? AND notebook_id = ?', [itemId, notebookId]);
  if (!r.changes) return res.status(404).json({ success: false, message: '条目不存在' });
  res.json({ success: true, message: '已从笔记本移除' });
});

// ============ Review Logs & Stats ============
router.get('/review-logs', (req: AuthRequest, res: Response) => {
  const days = parseInt(req.query.days as string) || 7;
  const data = queryAll("SELECT * FROM review_logs WHERE user_id = ? AND created_at >= datetime('now', '-' || ? || ' days') ORDER BY created_at DESC", [req.user!.id, days]);
  res.json({ success: true, data });
});

router.get('/stats', (req: AuthRequest, res: Response) => {
  const uid = req.user!.id;
  const days = Math.min(30, Math.max(7, parseInt(req.query.days as string, 10) || 7));
  const since = `-${days - 1} days`;

  const prog = queryOne(
    'SELECT COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) AS completed, COALESCE(SUM(CASE WHEN completed = 0 AND last_sentence > 0 THEN 1 ELSE 0 END), 0) AS in_progress, COUNT(*) AS touched FROM user_progress WHERE user_id = ?',
    [uid]
  );
  const recentEpisodes = queryAll(
    `SELECT COALESCE(v.original_id, CAST(v.id AS TEXT)) AS video_id, v.episode, v.title, up.completed, up.last_sentence, datetime(up.updated_at, 'localtime') AS updated_at
     FROM user_progress up JOIN videos v ON v.id = up.video_id WHERE up.user_id = ? ORDER BY up.updated_at DESC LIMIT 6`,
    [uid]
  );
  const favAgg = queryOne(
    `SELECT COALESCE(SUM(CASE WHEN item_type = 'video' THEN 1 ELSE 0 END), 0) AS fv,
            COALESCE(SUM(CASE WHEN item_type = 'sentence' THEN 1 ELSE 0 END), 0) AS fs,
            COALESCE(SUM(CASE WHEN item_type IN ('vocab','word') THEN 1 ELSE 0 END), 0) AS fw
     FROM favorites WHERE user_id = ?`,
    [uid]
  );
  const nbAgg = queryOne(
    `SELECT COALESCE(SUM(CASE WHEN ni.item_type IN ('vocab','word') THEN 1 ELSE 0 END), 0) AS nbw,
            COALESCE(SUM(CASE WHEN ni.item_type = 'sentence' THEN 1 ELSE 0 END), 0) AS nbs,
            COALESCE(SUM(CASE WHEN NOT EXISTS (
              SELECT 1 FROM review_states rs WHERE rs.user_id = n.user_id AND rs.item_id = ni.item_id
                AND (rs.item_type = ni.item_type OR (ni.item_type IN ('vocab','word') AND rs.item_type IN ('vocab','word')))
                AND rs.next_review_at IS NOT NULL AND rs.next_review_at > datetime('now')
            ) THEN 1 ELSE 0 END), 0) AS due
     FROM notebook_items ni JOIN notebooks n ON n.id = ni.notebook_id WHERE n.user_id = ?`,
    [uid]
  );
  const rsAgg = queryOne(
    `SELECT COALESCE(SUM(CASE WHEN familiarity_level >= 3 THEN 1 ELSE 0 END), 0) AS mastered,
            COALESCE(SUM(review_count), 0) AS state_reviews
     FROM review_states WHERE user_id = ?`,
    [uid]
  );
  const miscAgg = queryOne(
    `SELECT (SELECT COUNT(*) FROM notebooks WHERE user_id = ?) AS nbc,
            (SELECT COUNT(*) FROM notes WHERE user_id = ?) AS notes,
            (SELECT COUNT(*) FROM review_logs WHERE user_id = ?) AS log_total`,
    [uid, uid, uid]
  );
  const counts = { ...favAgg, ...nbAgg, ...rsAgg, ...miscAgg };

  const dayRows = queryAll(
    `SELECT d, SUM(v) AS v, SUM(s) AS s, SUM(r) AS r, SUM(rv) AS rv, SUM(rs) AS rs, SUM(rk) AS rk FROM (
       SELECT date(updated_at, 'localtime') AS d, 1 AS v, 0 AS s, 0 AS r, 0 AS rv, 0 AS rs, 0 AS rk FROM user_progress WHERE user_id = ? AND date(updated_at, 'localtime') >= date('now','localtime',?)
       UNION ALL SELECT date(created_at, 'localtime'), 0, 1, 0, 0, 0, 0 FROM favorites WHERE user_id = ? AND date(created_at, 'localtime') >= date('now','localtime',?)
       UNION ALL SELECT date(ni.created_at, 'localtime'), 0, 1, 0, 0, 0, 0 FROM notebook_items ni JOIN notebooks n ON n.id = ni.notebook_id WHERE n.user_id = ? AND date(ni.created_at, 'localtime') >= date('now','localtime',?)
       UNION ALL SELECT date(created_at, 'localtime'), 0, 0, 1, CASE WHEN item_type IN ('vocab','word') THEN 1 ELSE 0 END, CASE WHEN item_type = 'sentence' THEN 1 ELSE 0 END, CASE WHEN action = 'known' THEN 1 ELSE 0 END FROM review_logs WHERE user_id = ? AND date(created_at, 'localtime') >= date('now','localtime',?)
     ) GROUP BY d`,
    [uid, since, uid, since, uid, since, uid, since]
  );
  const dayMap = new Map(dayRows.map((r) => [String(r.d), r]));
  const today = new Date();
  const daily = Array.from({ length: days }, (_, i) => {
    const key = fmtLocal(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i));
    const row = dayMap.get(key);
    const videos = Number(row?.v || 0), saved = Number(row?.s || 0), reviews = Number(row?.r || 0);
    return { date: key, videos, saved, reviews, review_vocab: Number(row?.rv || 0), review_sentence: Number(row?.rs || 0), review_known: Number(row?.rk || 0), total: videos + saved + reviews };
  });

  const activeRows = queryAll(
    `SELECT d FROM (
       SELECT date(updated_at, 'localtime') AS d FROM user_progress WHERE user_id = ?
       UNION SELECT date(created_at, 'localtime') FROM favorites WHERE user_id = ?
       UNION SELECT date(ni.created_at, 'localtime') FROM notebook_items ni JOIN notebooks n ON n.id = ni.notebook_id WHERE n.user_id = ?
       UNION SELECT date(created_at, 'localtime') FROM review_logs WHERE user_id = ?
       UNION SELECT date(updated_at, 'localtime') FROM notes WHERE user_id = ?
     ) WHERE d IS NOT NULL`,
    [uid, uid, uid, uid, uid]
  );
  const activeSet = new Set(activeRows.map((r) => String(r.d)));
  const studiedToday = activeSet.has(fmtLocal(today));
  let streakDays = 0;
  for (let off = studiedToday ? 0 : 1; off < 365; off++) {
    if (activeSet.has(fmtLocal(new Date(today.getFullYear(), today.getMonth(), today.getDate() - off)))) streakDays++;
    else break;
  }

  res.json({
    success: true,
    data: {
      days, streak_days: streakDays, studied_today: studiedToday,
      courses: { total: getTotalVideoCount(), completed: Number(prog?.completed || 0), in_progress: Number(prog?.in_progress || 0), touched: Number(prog?.touched || 0) },
      collection: {
        fav_videos: Number(counts?.fv || 0), fav_sentences: Number(counts?.fs || 0), fav_vocabs: Number(counts?.fw || 0),
        notebook_count: Number(counts?.nbc || 0), notebook_vocabs: Number(counts?.nbw || 0), notebook_sentences: Number(counts?.nbs || 0), notes_count: Number(counts?.notes || 0),
      },
      review: {
        total_reviews: Math.max(Number(counts?.log_total || 0), Number(counts?.state_reviews || 0)),
        period_reviews: daily.reduce((s, d) => s + d.reviews, 0),
        period_known: daily.reduce((s, d) => s + d.review_known, 0),
        mastered_count: Number(counts?.mastered || 0), due_count: Number(counts?.due || 0),
      },
      daily, recent_episodes: recentEpisodes,
    },
  });
});

// ============ Review States ============
router.get('/review-states', (req: AuthRequest, res: Response) => {
  const data = queryAll(
    `SELECT rs.id, rs.item_type, rs.item_id, rs.familiarity_level, rs.next_review_at, rs.review_count, rs.updated_at,
            COALESCE(v.original_id, CAST(v.id AS TEXT)) AS video_id
     FROM review_states rs LEFT JOIN videos v ON v.id = rs.video_id WHERE rs.user_id = ?`,
    [req.user!.id]
  );
  res.json({ success: true, data });
});

router.post('/review-states', (req: AuthRequest, res: Response) => {
  const { video_id, item_type, item_id, familiarity_level, next_review_at, last_result_known } = req.body;
  if (!item_type || item_id === undefined || item_id === null) return res.status(400).json({ success: false, message: 'item_type 和 item_id 不能为空' });
  const dbVid = video_id ? resolveVideoDatabaseId(video_id) : null;
  if (video_id && !dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  const existing = queryOne('SELECT id, familiarity_level, review_count FROM review_states WHERE user_id = ? AND item_type = ? AND item_id = ?', [req.user!.id, item_type, String(item_id)]);
  const intervals = [0, 1, 3, 7, 14, 30];
  let nextLevel = Number(familiarity_level ?? existing?.familiarity_level ?? 0);
  let nextAt: string | null = next_review_at || null;
  if (typeof last_result_known === 'boolean') {
    nextLevel = last_result_known ? Math.min(5, Number(existing?.familiarity_level || 0) + 1) : 0;
    if (!nextAt) nextAt = new Date(Date.now() + (last_result_known ? intervals[nextLevel] : 0) * 86400000).toISOString().replace('T', ' ').slice(0, 19);
  }
  const nextCount = Number(existing?.review_count || 0) + 1;
  const stateId = existing
    ? (run("UPDATE review_states SET video_id = ?, familiarity_level = ?, next_review_at = ?, review_count = ?, updated_at = datetime('now') WHERE id = ?", [dbVid, nextLevel, nextAt, nextCount, existing.id]), existing.id)
    : run('INSERT INTO review_states (user_id, video_id, item_type, item_id, familiarity_level, next_review_at, review_count) VALUES (?, ?, ?, ?, ?, ?, 1)', [req.user!.id, dbVid, item_type, String(item_id), nextLevel, nextAt]).lastInsertRowid;
  run('INSERT INTO review_logs (user_id, video_id, item_type, item_id, action) VALUES (?, ?, ?, ?, ?)', [req.user!.id, dbVid, item_type, String(item_id), last_result_known === false ? 'unknown' : 'known']);
  res.json({ success: true, data: { id: stateId, familiarity_level: nextLevel, next_review_at: nextAt, review_count: nextCount }, message: '复习状态已保存' });
});

// ============ Devices / Profile / Feedback ============
router.get('/devices', (req: AuthRequest, res: Response) => {
  const devices = queryAll('SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen DESC', [req.user!.id]);
  res.json({ success: true, data: devices.map((d: any) => ({ ...d, is_current: Boolean(req.deviceId && d.device_id === req.deviceId) })) });
});

router.delete('/devices/:id', (req: AuthRequest, res: Response) => {
  const r = run('DELETE FROM devices WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
  if (!r.changes) return res.status(404).json({ success: false, message: '设备不存在' });
  invalidateAuthCache(req.user!.id);
  res.json({ success: true, message: '设备已移除' });
});

router.put('/profile', (req: AuthRequest, res: Response) => {
  const { name, nickname, avatar } = req.body;
  const display = nickname ?? name;
  if (display !== undefined && (typeof display !== 'string' || !display.trim())) return res.status(400).json({ success: false, message: '昵称不能为空' });
  const cur = queryOne('SELECT name, nickname, avatar FROM users WHERE id = ?', [req.user!.id]);
  run('UPDATE users SET name = ?, nickname = ?, avatar = ? WHERE id = ?', [display?.trim() || cur?.name || null, display?.trim() || cur?.nickname || null, avatar ?? cur?.avatar ?? null, req.user!.id]);
  res.json({ success: true, data: queryOne('SELECT id, phone, name, nickname, email, avatar, created_at FROM users WHERE id = ?', [req.user!.id]), message: '资料已更新' });
});

router.put('/email', (req: AuthRequest, res: Response) => {
  const { email } = req.body;
  if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim())) return res.status(400).json({ success: false, message: '邮箱格式无效' });
  run('UPDATE users SET email = ? WHERE id = ?', [email.trim(), req.user!.id]);
  res.json({ success: true, message: '邮箱已更新' });
});

router.post('/feedback', (req: AuthRequest, res: Response) => {
  const { type, content, contact } = req.body;
  if (!content || typeof content !== 'string' || !content.trim()) return res.status(400).json({ success: false, message: '反馈内容不能为空' });
  run('INSERT INTO feedback (user_id, type, content, contact) VALUES (?, ?, ?, ?)', [req.user!.id, type || null, content.trim(), contact || null]);
  res.json({ success: true, message: '感谢您的反馈' });
});

export default router;
