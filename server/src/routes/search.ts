import { Router, Request, Response } from 'express';
import { searchCachedTranscripts } from '../services/videoCache';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, message: '搜索关键词不能为空' });
  const { totalHits, results } = searchCachedTranscripts(q);
  res.json({ success: true, query: q, lang: /^[\x00-\x7F]+$/.test(q) ? 'en' : 'zh', total_hits: totalHits, video_count: results.length, results });
});

export default router;
