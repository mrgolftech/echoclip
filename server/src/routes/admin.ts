import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { config } from '../config';
import { queryOne, run, transaction } from '../db/connection';
import { invalidateAuthCache } from '../middleware/auth';
import { getMediaSourceMode, MediaSourceMode, rebuildCachedSubtitleIndex, setMediaSourceMode } from '../services/videoCache';
import { createActivationToken, findInviteRecord } from './activation';

const router = Router();
const activationUrl = (token: string) => `${config.admin.appBaseUrl}/activate/${token}`;

router.use((req: Request, res: Response, next: NextFunction) => {
  if (!config.admin.password) return res.status(503).json({ success: false, error: '管理员功能未配置' });
  const a = Buffer.from(String(req.body?.adminPassword || '')), b = Buffer.from(config.admin.password);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(403).json({ success: false, error: '管理员密码错误' });
  next();
});

router.post('/generate-link', (req: Request, res: Response) => {
  const phone = String(req.body?.phone || '').trim();
  if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, message: '手机号格式不正确' });
  if (queryOne('SELECT id FROM users WHERE phone = ?', [phone])) return res.status(409).json({ success: false, message: '该手机号已注册' });
  const password = randomBytes(6).toString('base64url').slice(0, 8);
  const token = createActivationToken();
  transaction(() => {
    const uid = run('INSERT INTO users (phone, password, is_active) VALUES (?, ?, 0)', [phone, bcrypt.hashSync(password, 10)]).lastInsertRowid;
    run('INSERT INTO activation_links (token, user_id, phone, initial_password) VALUES (?, ?, ?, ?)', [token, uid, phone, password]);
  });
  res.json({ success: true, code: token, link: activationUrl(token), phone, password });
});

function generateBatchCodes(req: Request, res: Response) {
  const count = Number.parseInt(String(req.body?.count ?? 1), 10);
  if (!Number.isInteger(count) || count < 1 || count > 500) return res.status(400).json({ success: false, message: '生成数量必须为 1 到 500' });
  const codes: string[] = [], links: string[] = [];
  transaction(() => {
    for (let i = 0; i < count; i++) {
      const code = createActivationToken();
      run('INSERT INTO activation_links (token) VALUES (?)', [code]);
      codes.push(code); links.push(activationUrl(code));
    }
  });
  res.json({ success: true, codes, links });
}
router.post('/generate-codes', generateBatchCodes);
router.post('/batch-generate', generateBatchCodes);

router.post('/disable-user', (req: Request, res: Response) => {
  const link = findInviteRecord(req.body?.code ?? req.body?.link);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (!link.user_id || !link.used_at) return res.status(409).json({ success: false, message: '该注册码尚未激活账号' });
  const active = req.body?.active === true;
  run(active ? 'UPDATE users SET is_active = 1 WHERE id = ?' : 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE id = ?', [link.user_id]);
  const devicesRemoved = active ? 0 : run('DELETE FROM devices WHERE user_id = ?', [link.user_id]).changes;
  invalidateAuthCache(link.user_id);
  res.json({ success: true, phone: link.phone, action: active ? 'enabled' : 'disabled', devicesRemoved, message: active ? '账号已恢复' : '账号已停用，已移除登录设备' });
});

router.post('/void-link', (req: Request, res: Response) => {
  const link = findInviteRecord(req.body?.code ?? req.body?.link);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (link.used_at) return res.status(409).json({ success: false, message: '已使用的注册码不能作废' });
  run("UPDATE activation_links SET voided_at = datetime('now'), initial_password = NULL, user_id = NULL WHERE id = ?", [link.id]);
  if (link.user_id) run('DELETE FROM users WHERE id = ? AND is_active = 0', [link.user_id]);
  res.json({ success: true, message: '注册码已作废' });
});

router.post('/rebuild-subtitle-index', (_req: Request, res: Response) => {
  const { videosProcessed, subtitlesIndexed } = rebuildCachedSubtitleIndex();
  res.json({ success: true, videos_processed: videosProcessed, subtitles_indexed: subtitlesIndexed });
});

router.get('/media-source', (_req: Request, res: Response) => res.json({ success: true, mode: getMediaSourceMode() }));
router.put('/media-source', (req: Request, res: Response) => {
  const mode = String(req.body?.mode || '').toLowerCase() as MediaSourceMode;
  if (!['cdn', 'local', 'local-first'].includes(mode)) return res.status(400).json({ success: false, message: 'mode 必须为 cdn、local 或 local-first' });
  res.json({ success: true, mode: setMediaSourceMode(mode) });
});

export default router;
