import { Router, Request, Response } from 'express';
import { getCachedVideoByEpisodeJson, getCachedVideoByIdJson, getCachedVideoListJson } from '../services/videoCache';

const router = Router();
const sendJson = (res: Response, body: string) => res.type('application/json; charset=utf-8').send(body);

router.get('/', (req: Request, res: Response) => {
  const { category, level, accent, gender, author, sort = 'desc', include_transcript } = req.query;
  sendJson(res, getCachedVideoListJson({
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
  const json = getCachedVideoByEpisodeJson(ep);
  return json ? sendJson(res, json) : res.status(404).json({ success: false, message: '课程不存在' });
});

router.get('/:id', (req: Request, res: Response) => {
  const json = getCachedVideoByIdJson(req.params.id);
  return json ? sendJson(res, json) : res.status(404).json({ success: false, message: '课程不存在' });
});

export default router;
