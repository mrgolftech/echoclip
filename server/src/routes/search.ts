import { Router, Request, Response } from 'express';
import { searchCachedTranscriptsPayload, sendCachedPayload } from '../services/videoCache';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, message: '搜索关键词不能为空' });
  sendCachedPayload(req, res, searchCachedTranscriptsPayload(q));
});

export default router;
