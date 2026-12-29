import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { getCachedClipPayload, searchCachedClipsPayload, searchCachedTranscriptsPayload, sendCachedPayload } from '../services/videoCache';

const router = Router();
router.use(authMiddleware);

router.get('/', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, message: '搜索关键词不能为空' });
  sendCachedPayload(req, res, searchCachedTranscriptsPayload(q));
});

router.get('/clip', (req: Request, res: Response) => {
  const episode = Number(req.query.episode);
  const index = Number(req.query.index);
  if (!Number.isInteger(episode) || episode <= 0 || !Number.isInteger(index) || index < 0) {
    return res.status(400).json({ success: false, message: '无效的集数或句子索引' });
  }
  const payload = getCachedClipPayload(episode, index);
  if (!payload) return res.status(404).json({ success: false, message: '未找到对应原声片段' });
  sendCachedPayload(req, res, payload);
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
