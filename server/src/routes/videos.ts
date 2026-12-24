import { Router, Request, Response } from 'express';
import { getCachedVideoByEpisodePayload, getCachedVideoByIdPayload, getCachedVideoListPayload, sendCachedPayload } from '../services/videoCache';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  const { category, level, accent, gender, author, sort = 'desc', include_transcript } = req.query;
  sendCachedPayload(req, res, getCachedVideoListPayload({
    category: typeof category === 'string' ? category : undefined,
    level: typeof level === 'string' ? level : undefined,
    accent: typeof accent === 'string' ? accent : undefined,
    gender: typeof gender === 'string' ? gender : undefined,
    author: typeof author === 'string' ? author : undefined,
    sort: sort === 'asc' ? 'asc' : 'desc',
    includeTranscript: include_transcript === 'true' || include_transcript === '1',
  }));
});

router.get('/episode/:episode', (req: Request, res: Response) => {
  const ep = parseInt(req.params.episode, 10);
  if (isNaN(ep)) return res.status(400).json({ success: false, message: '期号无效' });
  const payload = getCachedVideoByEpisodePayload(ep);
  return payload ? sendCachedPayload(req, res, payload) : res.status(404).json({ success: false, message: '课程不存在' });
});

router.get('/:id', (req: Request, res: Response) => {
  const payload = getCachedVideoByIdPayload(req.params.id);
  return payload ? sendCachedPayload(req, res, payload) : res.status(404).json({ success: false, message: '课程不存在' });
});

export default router;
