import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { AuthRequest } from '../types';
import { queryOne } from '../db/connection';

export { AuthRequest } from '../types';

interface CachedAuth { isActive: number; tokenVersion: number; devices: Set<string>; expiresAt: number; }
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
    const user = queryOne('SELECT is_active, token_version FROM users WHERE id = ?', [userId]);
    if (!user) return null;
    entry = { isActive: Number(user.is_active ?? 1), tokenVersion: Number(user.token_version || 0), devices: new Set(), expiresAt: now + AUTH_TTL_MS };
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

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ success: false, message: '未提供认证令牌' });
  try {
    const decoded = jwt.verify(h.slice(7), config.jwt.secret) as { id: number; phone: string; deviceId?: string; tokenVersion?: number };
    const state = checkUser(decoded.id, decoded.deviceId);
    if (!state || state.isActive === 0) return res.status(401).json({ success: false, error: 'account_disabled', message: '账号已停用' });
    if (Number(decoded.tokenVersion || 0) !== state.tokenVersion) return res.status(401).json({ success: false, error: 'auth_invalidated', message: '登录状态已失效' });
    if (decoded.deviceId && !state.deviceOk) return res.status(401).json({ success: false, error: 'device_removed', message: '当前设备已被移除' });
    if (decoded.deviceId) req.deviceId = decoded.deviceId;
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ success: false, message: '令牌无效或已过期' });
  }
}

export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(h.slice(7), config.jwt.secret) as { id: number; phone: string; deviceId?: string; tokenVersion?: number };
      const state = checkUser(decoded.id);
      if (state && state.isActive !== 0 && Number(decoded.tokenVersion || 0) === state.tokenVersion) req.user = decoded;
    } catch {}
  }
  next();
}
