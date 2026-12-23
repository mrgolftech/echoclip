import jwt, { SignOptions } from 'jsonwebtoken';
import { config } from '../config';
import { queryOne, run } from '../db/connection';
import { invalidateAuthCache } from '../middleware/auth';

export const publicUser = (u: any) => ({
  id: u.id, phone: u.phone, name: u.nickname || u.name, nickname: u.nickname || u.name,
  email: u.email || null, avatar: u.avatar || null, created_at: u.created_at,
});

export function registerDevice(userId: number, deviceId?: string, deviceName?: string) {
  if (!deviceId) return;
  const name = deviceName || 'Unknown Browser';
  const existing = queryOne('SELECT id FROM devices WHERE user_id = ? AND device_id = ?', [userId, deviceId]);
  if (existing) run("UPDATE devices SET device_name = ?, last_seen = datetime('now') WHERE id = ?", [name, existing.id]);
  else run('INSERT INTO devices (user_id, device_id, device_name) VALUES (?, ?, ?)', [userId, deviceId, name]);
  invalidateAuthCache(userId);
}

export const signToken = (user: any, deviceId?: string) => jwt.sign(
  { id: user.id, phone: user.phone, tokenVersion: Number(user.token_version || 0), ...(deviceId ? { deviceId } : {}) },
  config.jwt.secret,
  { expiresIn: config.jwt.expiresIn as SignOptions['expiresIn'] },
);
