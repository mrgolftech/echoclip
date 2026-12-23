import jwt, { SignOptions } from 'jsonwebtoken';
import { config } from '../config';
import { queryAll, queryOne, run } from '../db/connection';
import { invalidateAuthCache } from '../middleware/auth';
import { getSiteConfig } from './audit';

export const publicUser = (u: any) => ({
  id: u.id, phone: u.phone, name: u.nickname || u.name, nickname: u.nickname || u.name,
  email: u.email || null, avatar: u.avatar || null, role: u.role || 'user', created_at: u.created_at,
});

export function registerDevice(userId: number, deviceId?: string, deviceName?: string) {
  if (!deviceId) return;
  const name = deviceName || 'Unknown Browser';
  const existing = queryOne('SELECT id FROM devices WHERE user_id = ? AND device_id = ?', [userId, deviceId]);
  if (existing) run("UPDATE devices SET device_name = ?, last_seen = datetime('now') WHERE id = ?", [name, existing.id]);
  else run('INSERT INTO devices (user_id, device_id, device_name) VALUES (?, ?, ?)', [userId, deviceId, name]);
  const maxDev = getSiteConfig().maxDevicesPerUser;
  if (maxDev > 0) {
    const devs = queryAll('SELECT id FROM devices WHERE user_id = ? ORDER BY last_seen DESC, id DESC', [userId]);
    for (const old of devs.slice(maxDev)) run('DELETE FROM devices WHERE id = ?', [old.id]);
  }
  invalidateAuthCache(userId);
}

export const signToken = (user: any, deviceId?: string) => jwt.sign(
  { id: user.id, phone: user.phone, role: user.role || 'user', tokenVersion: Number(user.token_version || 0), ...(deviceId ? { deviceId } : {}) },
  config.jwt.secret,
  { expiresIn: config.jwt.expiresIn as SignOptions['expiresIn'] },
);
