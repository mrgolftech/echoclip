import { randomBytes } from 'node:crypto';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { queryOne, run } from '../db/connection';
import { publicUser, registerDevice, signToken } from '../services/authTokens';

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

router.get('/:token', (req: Request, res: Response) => {
  const link = findInviteRecord(req.params.token);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (link.used_at) return res.json({ success: true, used: true, phone: link.phone });
  if (!link.phone) return res.json({ success: true, status: 'pending' });
  res.json({ success: true, used: false, phone: link.phone, password: link.initial_password });
});

router.post('/:token', (req: Request, res: Response) => {
  const link = findInviteRecord(req.params.token);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (link.used_at) return res.status(409).json({ success: false, message: '该注册码已被使用' });
  const { deviceId, deviceName } = req.body || {};
  let user: any;
  if (link.phone) {
    user = queryOne('SELECT * FROM users WHERE id = ?', [link.user_id]);
    if (!user) return res.status(404).json({ success: false, message: '账号不存在' });
    run('UPDATE users SET is_active = 1 WHERE id = ?', [user.id]);
  } else {
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    const email = String(req.body?.email || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, message: '手机号格式不正确' });
    if (password.length < 6) return res.status(400).json({ success: false, message: '密码至少 6 位' });
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: '邮箱格式不正确' });
    if (queryOne('SELECT id FROM users WHERE phone = ?', [phone])) return res.status(409).json({ success: false, message: '该手机号已注册' });
    const uid = run('INSERT INTO users (phone, password, email, is_active) VALUES (?, ?, ?, 1)', [phone, bcrypt.hashSync(password, 10), email || null]).lastInsertRowid;
    user = queryOne('SELECT * FROM users WHERE id = ?', [uid]);
    run('UPDATE activation_links SET user_id = ?, phone = ? WHERE id = ?', [user.id, phone, link.id]);
  }
  run("UPDATE activation_links SET used_at = datetime('now'), initial_password = NULL WHERE id = ?", [link.id]);
  registerDevice(user.id, deviceId, deviceName);
  const refreshed = queryOne('SELECT * FROM users WHERE id = ?', [user.id]);
  res.json({ success: true, token: signToken(refreshed, deviceId), data: publicUser(refreshed) });
});

export function createActivationToken(): string {
  const bytes = randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `ECHO-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export default router;
