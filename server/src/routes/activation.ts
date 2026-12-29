import { randomBytes } from 'node:crypto';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { queryOne, run } from '../db/connection';
import { authLimiter } from '../middleware/rateLimit';
import { publicUser, registerDevice, setMediaAuthCookie, signToken } from '../services/authTokens';
import { getClientIp, getSiteConfig, recordAuditLog } from '../services/audit';

const router = Router();
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function normalizeInviteCode(raw: unknown): string {
  const text = String(raw || '').trim();
  const m = text.match(/\/activate\/([a-zA-Z0-9_-]+)/);
  return (m ? m[1] : text).trim();
}

export function findInviteRecord(rawCode: unknown) {
  const code = normalizeInviteCode(rawCode);
  return code ? queryOne('SELECT * FROM activation_links WHERE UPPER(token) = UPPER(?) AND voided_at IS NULL', [code]) : undefined;
}

router.get('/:token', authLimiter, (req: Request, res: Response) => {
  const link = findInviteRecord(req.params.token);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (link.used_at) return res.json({ success: true, valid: true, used: true, status: 'used' });
  if (!link.phone) return res.json({ success: true, valid: true, used: false, status: 'pending' });
  return res.json({ success: true, valid: true, used: false, status: 'bound' });
});

router.post('/:token', authLimiter, async (req: Request, res: Response, next) => {
  try {
    const link = findInviteRecord(req.params.token);
    if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
    if (link.used_at) return res.status(409).json({ success: false, message: '该注册码已被使用' });
    const { deviceId, deviceName } = req.body || {};
    let user: any;
    if (link.phone) {
      user = queryOne('SELECT * FROM users WHERE id = ?', [link.user_id]);
      if (!user) return res.status(404).json({ success: false, message: '账号不存在' });
      const password = String(req.body?.password || '');
      if (!password) return res.status(400).json({ success: false, message: '请输入管理员提供的初始密码' });
      const ok = await bcrypt.compare(password, user.password);
      if (!ok) return res.status(401).json({ success: false, message: '初始密码错误' });
      run('UPDATE users SET is_active = 1 WHERE id = ?', [user.id]);
    } else {
      if (!getSiteConfig().allowRegistration) return res.status(403).json({ success: false, message: '站点已暂停新用户注册' });
      const phone = String(req.body?.phone || '').trim();
      const password = String(req.body?.password || '');
      const email = String(req.body?.email || '').trim();
      if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, message: '手机号格式不正确' });
      if (password.length < 6) return res.status(400).json({ success: false, message: '密码至少 6 位' });
      if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: '邮箱格式不正确' });
      if (queryOne('SELECT id FROM users WHERE phone = ?', [phone])) return res.status(409).json({ success: false, message: '该手机号已注册' });
      const uid = run('INSERT INTO users (phone, password, email, is_active) VALUES (?, ?, ?, 1)', [phone, await bcrypt.hash(password, 10), email || null]).lastInsertRowid;
      user = queryOne('SELECT * FROM users WHERE id = ?', [uid]);
      run('UPDATE activation_links SET user_id = ?, phone = ? WHERE id = ?', [user.id, phone, link.id]);
    }
    const clientIp = getClientIp(req);
    const regDevice = String(deviceName || '').trim().slice(0, 120) || null;
    const regUa = String(req.headers['user-agent'] || '').slice(0, 300) || null;
    run("UPDATE activation_links SET used_at = datetime('now'), used_ip = ?, used_device = ?, used_user_agent = ?, initial_password = NULL WHERE id = ?", [clientIp, regDevice, regUa, link.id]);
    registerDevice(user.id, deviceId, deviceName);
    run("UPDATE users SET last_active_at = datetime('now'), last_ip = ? WHERE id = ?", [clientIp, user.id]);
    recordAuditLog({ req, userId: user.id, phone: user.phone, action: 'auth.register', target: link.token, detail: { deviceName: regDevice || 'Unknown', via: 'activate' } });
    const refreshed = queryOne('SELECT * FROM users WHERE id = ?', [user.id]);
    const jwtToken = signToken(refreshed, deviceId);
    setMediaAuthCookie(req, res, jwtToken);
    res.json({ success: true, token: jwtToken, data: publicUser(refreshed) });
  } catch (err) {
    next(err);
  }
});

export function createActivationToken(): string {
  const bytes = randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `ECHO-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export default router;
