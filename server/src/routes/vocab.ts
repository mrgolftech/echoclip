import { Router, Request, Response } from 'express';
import { getCachedVocabOccurrences } from '../services/videoCache';

const router = Router();

router.get('/occurrences', (req: Request, res: Response) => {
  const { word, exclude_video_id } = req.query;
  if (!word || typeof word !== 'string') return res.status(400).json({ success: false, message: 'word 参数不能为空' });
  const excludeId = typeof exclude_video_id === 'string' && exclude_video_id ? exclude_video_id : undefined;
  res.json({ success: true, data: getCachedVocabOccurrences(word, excludeId) });
});

export default router;
