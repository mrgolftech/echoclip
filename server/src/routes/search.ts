import { Router, Request, Response } from 'express';
import { searchCachedClipsPayload, searchCachedTranscriptsPayload, sendCachedPayload } from '../services/videoCache';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, message: '搜索关键词不能为空' });
  sendCachedPayload(req, res, searchCachedTranscriptsPayload(q));
});

router.get('/clips', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, message: '查询关键词不能为空' });
  const accent = typeof req.query.accent === 'string' ? req.query.accent.trim() : '';
  const preferOtherOf = typeof req.query.prefer_other === 'string' ? req.query.prefer_other.trim() : '';
  const pin = typeof req.query.pin === 'string' ? req.query.pin.trim() : '';
  const limit = req.query.limit ? Number(req.query.limit) : 40;
  sendCachedPayload(req, res, searchCachedClipsPayload(q, { accent, preferOtherOf, pin, limit }));
});

export default router;
