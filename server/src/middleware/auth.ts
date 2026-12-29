import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { AuthRequest } from '../types';
import { queryOne } from '../db/connection';
import { touchUserActivity } from '../services/audit';

export { AuthRequest } from '../types';

interface CachedAuth { isActive: number; tokenVersion: number; role: string; devices: Set<string>; expiresAt: number; }
const AUTH_TTL_MS = 30_000;
const authCache = new Map<number, CachedAuth>();

export function invalidateAuthCache(userId?: number) {
  if (userId !== undefined) authCache.delete(userId);
  else authCache.clear();
}

function checkUser(userId: number, deviceId?: string) {
  const now = Date.now();
  let entry = authCache.get(userId);
  if (!entry || entry.expiresAt <= now) {
    const user = queryOne('SELECT is_active, token_version, role FROM users WHERE id = ?', [userId]);
    if (!user) return null;
    entry = {
      isActive: Number(user.is_active ?? 1),
      tokenVersion: Number(user.token_version || 0),
      role: String(user.role || 'user'),
      devices: new Set(),
      expiresAt: now + AUTH_TTL_MS,
    };
    if (authCache.size > 512) authCache.clear();
    authCache.set(userId, entry);
  }
  if (deviceId && !entry.devices.has(deviceId)) {
    const dev = queryOne('SELECT id FROM devices WHERE user_id = ? AND device_id = ?', [userId, deviceId]);
    if (!dev) return { ...entry, deviceOk: false };
    entry.devices.add(deviceId);
  }
  return { ...entry, deviceOk: true };
}

function readCookie(req: AuthRequest, name: string): string {
  const raw = String(req.headers.cookie || '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return ''; }
    }
  }
  return '';
}

function verifyTokenString(token: string) {
  try {
    const decoded = jwt.verify(token, config.jwt.secret) as { id: number; phone: string; deviceId?: string; tokenVersion?: number };
    const state = checkUser(decoded.id, decoded.deviceId);
    if (!state || state.isActive === 0) return { error: 'account_disabled', message: '账号已停用' };
    if (Number(decoded.tokenVersion || 0) !== state.tokenVersion) return { error: 'auth_invalidated', message: '登录状态已失效' };
    if (decoded.deviceId && !state.deviceOk) return { error: 'device_removed', message: '当前设备已被移除' };
    return { user: { ...decoded, role: state.role } };
  } catch {
    return { error: 'invalid_token', message: '令牌无效或已过期' };
  }
}

export function verifyBearerUser(req: AuthRequest) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return null;
  return verifyTokenString(h.slice(7));
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const result = verifyBearerUser(req);
  if (!result) return res.status(401).json({ success: false, message: '未提供认证令牌' });
  if ('error' in result) return res.status(401).json({ success: false, error: result.error, message: result.message });
  if (result.user.deviceId) req.deviceId = result.user.deviceId;
  req.user = result.user;
  touchUserActivity(result.user.id, req);
  next();
}

export function mediaAuthMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : readCookie(req, 'ec_media_auth');
  if (!token) return res.status(401).json({ success: false, message: '未登录，无法访问媒体资源' });
  const result = verifyTokenString(token);
  if ('error' in result) return res.status(401).json({ success: false, error: result.error, message: result.message });
  if (result.user.deviceId) req.deviceId = result.user.deviceId;
  req.user = result.user;
  res.setHeader('Cache-Control', 'private, max-age=604800');
  next();
}

export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction) {
  const result = verifyBearerUser(req);
  if (result && 'user' in result) req.user = result.user;
  next();
}
