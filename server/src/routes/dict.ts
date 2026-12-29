import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { lookupDictionary, resolveWordAudioFile } from '../services/dictionary';

const router = Router();
router.use(authMiddleware);

router.post('/lookup', async (req: Request, res: Response) => {
  const rawTerm = typeof req.body?.term === 'string' && req.body.term.trim() ? req.body.term : typeof req.body?.word === 'string' ? req.body.word : '';
  const r = await lookupDictionary({ term: rawTerm, videoId: req.body?.videoId, subtitleIndex: req.body?.subtitleIndex, detail: req.body?.detail !== false });
  if (r.status !== 200) return res.status(r.status).json({ success: false, message: r.error || '查词失败' });
  return res.json({ success: true, data: r.data, cacheKey: r.cacheKey, source: r.source });
});

router.post('/words', async (req: Request, res: Response) => {
  const words = req.body?.words;
  const detail = req.body?.detail === true;
  if (!Array.isArray(words) || !words.length) return res.status(400).json({ success: false, message: 'words 必须是非空数组' });
  if (words.length > 200) return res.status(400).json({ success: false, message: '一次最多 200 个单词' });
  const results: any[] = new Array(words.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, words.length) }, async () => {
    while (cursor < words.length) {
      const idx = cursor++, w = String(words[idx] || '');
      const r = await lookupDictionary({ term: w, detail });
      results[idx] = r.status === 200 ? { ...r.data, source: r.source } : { word: w, error: r.error };
    }
  }));
  return res.json({ success: true, count: results.length, data: results });
});

router.get('/audio', async (req: Request, res: Response) => {
  const word = typeof req.query.word === 'string' ? req.query.word : '';
  const accent = req.query.accent === 'uk' ? 'uk' : 'us';
  if (!word.trim()) return res.status(400).json({ success: false, message: '缺少 word 参数' });
  const filePath = await resolveWordAudioFile(word, accent);
  if (!filePath) return res.status(404).json({ success: false, message: '未获取到发音音频' });
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('X-Audio-Source', 'youdao');
  res.setHeader('Cache-Control', 'private, max-age=31536000');
  return res.sendFile(filePath);
});

export default router;
