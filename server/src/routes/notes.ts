import { Router, Response } from 'express';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { queryAll, queryOne, run } from '../db/connection';
import { resolveVideoDatabaseId } from '../db/videos';

const router = Router();
router.use(authMiddleware);

router.get('/:videoId', (req: AuthRequest, res: Response) => {
  const dbVid = resolveVideoDatabaseId(req.params.videoId);
  if (!dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  const data = queryAll(
    'SELECT n.id, v.original_id AS video_id, n.subtitle_index, n.content, n.created_at, n.updated_at FROM notes n JOIN videos v ON v.id = n.video_id WHERE n.user_id = ? AND n.video_id = ? ORDER BY n.subtitle_index ASC',
    [req.user!.id, dbVid]
  );
  res.json({ success: true, data });
});

router.post('/', (req: AuthRequest, res: Response) => {
  const { video_id, subtitle_index, content } = req.body;
  const dbVid = resolveVideoDatabaseId(video_id);
  if (!dbVid) return res.status(404).json({ success: false, message: '课程不存在' });
  if (!Number.isInteger(subtitle_index) || typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ success: false, message: '字幕序号和笔记内容不能为空' });
  }
  const existing = queryOne('SELECT id FROM notes WHERE user_id = ? AND video_id = ? AND subtitle_index = ?', [req.user!.id, dbVid, subtitle_index]);
  if (existing) {
    run("UPDATE notes SET content = ?, updated_at = datetime('now') WHERE id = ?", [content.trim(), existing.id]);
    return res.json({ success: true, data: { id: existing.id }, message: '笔记已更新' });
  }
  const r = run('INSERT INTO notes (user_id, video_id, subtitle_index, content) VALUES (?, ?, ?, ?)', [req.user!.id, dbVid, subtitle_index, content.trim()]);
  res.json({ success: true, data: { id: r.lastInsertRowid }, message: '笔记已保存' });
});

router.delete('/:videoId/:subtitleIndex', (req: AuthRequest, res: Response) => {
  const dbVid = resolveVideoDatabaseId(req.params.videoId);
  const idx = Number.parseInt(req.params.subtitleIndex, 10);
  if (!dbVid || !Number.isInteger(idx)) return res.status(404).json({ success: false, message: '笔记不存在' });
  const r = run('DELETE FROM notes WHERE user_id = ? AND video_id = ? AND subtitle_index = ?', [req.user!.id, dbVid, idx]);
  if (!r.changes) return res.status(404).json({ success: false, message: '笔记不存在' });
  res.json({ success: true, message: '笔记已删除' });
});

export default router;
