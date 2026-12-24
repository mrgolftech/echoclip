import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { queryOne, run } from '../db/connection';
import { authMiddleware, AuthRequest, invalidateAuthCache } from '../middleware/auth';
import { authLimiter } from '../middleware/rateLimit';
import { User } from '../types';
import { publicUser, registerDevice, signToken } from '../services/authTokens';
import { getClientIp, getSiteConfig, recordAuditLog } from '../services/audit';
import { findInviteRecord } from './activation';

const router = Router();

router.post('/login', authLimiter, (req: Request, res: Response, next) => {
  const { phone, password, deviceId, deviceName } = req.body;
  if (!phone || !password) return res.status(400).json({ success: false, message: '手机号和密码不能为空' });
  const user = queryOne('SELECT * FROM users WHERE phone = ?', [phone]) as User | undefined;
  if (!user) {
    recordAuditLog({ req, phone: String(phone), action: 'auth.login_failed', detail: 'user_not_found' });
    return res.status(401).json({ success: false, message: '手机号或密码错误' });
  }
  if (user.is_active === 0) {
    recordAuditLog({ req, userId: user.id, phone: user.phone, action: 'auth.login_failed', detail: 'account_disabled' });
    return res.status(403).json({ success: false, message: '账号已停用' });
  }
  void bcrypt.compare(password, user.password).then((ok) => {
    if (!ok) {
      recordAuditLog({ req, userId: user.id, phone: user.phone, action: 'auth.login_failed', detail: 'wrong_password' });
      return res.status(401).json({ success: false, message: '手机号或密码错误' });
    }
    registerDevice(user.id, deviceId, deviceName);
    run("UPDATE users SET last_active_at = datetime('now'), last_ip = ? WHERE id = ?", [getClientIp(req), user.id]);
    recordAuditLog({ req, userId: user.id, phone: user.phone, action: 'auth.login', detail: { deviceName: deviceName || 'Unknown' } });
    res.json({ success: true, data: { token: signToken(user, deviceId), user: publicUser(user) } });
  }).catch(next);
});

router.post('/register', authLimiter, (req: Request, res: Response, next) => {
  if (!getSiteConfig().allowRegistration) return res.status(403).json({ success: false, message: '站点已暂停新用户注册' });
  const rawCode = req.body?.code ?? req.body?.inviteCode ?? req.body?.token;
  const phone = String(req.body?.phone || '').trim();
  const password = String(req.body?.password || '');
  const { name, nickname, deviceId, deviceName } = req.body || {};
  if (!rawCode) return res.status(400).json({ success: false, message: '请输入注册码' });
  const invite = findInviteRecord(rawCode);
  if (!invite) return res.status(404).json({ success: false, message: '注册码无效' });
  if (invite.used_at) return res.status(409).json({ success: false, message: '该注册码已被使用' });
  if (!phone || !password) return res.status(400).json({ success: false, message: '手机号和密码不能为空' });
  if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, message: '手机号格式不正确' });
  if (password.length < 6) return res.status(400).json({ success: false, message: '密码至少6位' });
  if (invite.phone && invite.phone !== phone) return res.status(400).json({ success: false, message: '该注册码已绑定其他手机号' });

  void bcrypt.hash(password, 10).then((hashed) => {
    const display = (nickname || name || '').trim() || null;
    let userId: number;
    if (invite.user_id) {
      userId = invite.user_id;
      run('UPDATE users SET password = ?, name = COALESCE(?, name), nickname = COALESCE(?, nickname), is_active = 1 WHERE id = ?', [hashed, display, display, userId]);
    } else {
      if (queryOne('SELECT id FROM users WHERE phone = ?', [phone])) return res.status(409).json({ success: false, message: '该手机号已注册' });
      userId = run('INSERT INTO users (phone, password, name, nickname, is_active) VALUES (?, ?, ?, ?, 1)', [phone, hashed, display, display]).lastInsertRowid;
    }
    const clientIp = getClientIp(req);
    const regDevice = String(deviceName || '').trim().slice(0, 120) || null;
    const regUa = String(req.headers['user-agent'] || '').slice(0, 300) || null;
    run("UPDATE activation_links SET user_id = ?, phone = ?, used_at = datetime('now'), used_ip = ?, used_device = ?, used_user_agent = ?, initial_password = NULL WHERE id = ?", [userId, phone, clientIp, regDevice, regUa, invite.id]);
    const user = queryOne('SELECT * FROM users WHERE id = ?', [userId]);
    registerDevice(userId, deviceId, deviceName);
    run("UPDATE users SET last_active_at = datetime('now'), last_ip = ? WHERE id = ?", [clientIp, userId]);
    recordAuditLog({ req, userId, phone, action: 'auth.register', target: invite.token, detail: { deviceName: regDevice || 'Unknown' } });
    res.json({ success: true, data: { token: signToken(user, deviceId), user: publicUser(user) } });
  }).catch(next);
});

router.get('/me', authMiddleware, (req: AuthRequest, res: Response) => {
  const user = queryOne('SELECT id, phone, name, nickname, email, avatar, role, created_at FROM users WHERE id = ?', [req.user!.id]);
  if (!user) return res.status(404).json({ success: false, message: '用户不存在' });
  res.json({ success: true, data: publicUser(user) });
});

router.post('/change-password', authMiddleware, (req: AuthRequest, res: Response, next) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) return res.status(400).json({ success: false, message: '旧密码和新密码不能为空' });
  if (newPassword.length < 6) return res.status(400).json({ success: false, message: '新密码至少6位' });
  const user = queryOne('SELECT * FROM users WHERE id = ?', [req.user!.id]) as User;
  void bcrypt.compare(oldPassword, user.password).then((ok) => {
    if (!ok) { res.status(401).json({ success: false, message: '旧密码错误' }); return; }
    return bcrypt.hash(newPassword, 10).then((hashed) => {
      run('UPDATE users SET password = ?, token_version = token_version + 1 WHERE id = ?', [hashed, req.user!.id]);
      invalidateAuthCache(req.user!.id);
      recordAuditLog({ req, userId: user.id, phone: user.phone, action: 'auth.change_password' });
      res.json({ success: true, message: '密码修改成功' });
    });
  }).catch(next);
});

router.post('/verify-link', (req: Request, res: Response) => {
  const link = findInviteRecord(req.body?.code ?? req.body?.token);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (!link.used_at || !link.phone) return res.status(409).json({ success: false, message: '该注册码尚未注册账号' });
  res.json({ success: true, phone: link.phone });
});

router.post('/reset-by-link', (req: Request, res: Response, next) => {
  const { code, token, newPassword } = req.body || {};
  const link = findInviteRecord(code ?? token);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (!link.used_at || !link.user_id) return res.status(409).json({ success: false, message: '该注册码尚未注册账号' });
  if (typeof newPassword !== 'string' || newPassword.length < 6) return res.status(400).json({ success: false, message: '新密码至少 6 位' });
  void bcrypt.hash(newPassword, 10).then((hashed) => {
    run('UPDATE users SET password = ?, token_version = token_version + 1 WHERE id = ?', [hashed, link.user_id]);
    run('DELETE FROM devices WHERE user_id = ?', [link.user_id]);
    invalidateAuthCache(link.user_id);
    recordAuditLog({ req, userId: link.user_id, phone: link.phone, action: 'auth.reset_password', target: link.token });
    res.json({ success: true, phone: link.phone, message: '密码重置成功' });
  }).catch(next);
});

export default router;
