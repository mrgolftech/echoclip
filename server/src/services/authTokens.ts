import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { config } from '../config';
import { queryAll, queryOne, run } from '../db/connection';
import { invalidateAuthCache } from '../middleware/auth';
import { getSiteConfig } from './audit';

export const MEDIA_AUTH_COOKIE = 'ec_media_auth';
const RESET_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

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

function parseMaxAgeMs(expiresIn: string): number {
  const m = String(expiresIn || '7d').trim().match(/^(\d+)([smhd])$/i);
  if (!m) return 7 * 86400_000;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  return n * (unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3600_000 : 86400_000);
}

export function setMediaAuthCookie(req: Request, res: Response, token: string) {
  const isSecure = config.environment === 'production' || req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  const maxAgeSec = Math.max(60, Math.floor(parseMaxAgeMs(String(config.jwt.expiresIn)) / 1000));
  const parts = [
    `${MEDIA_AUTH_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/media',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearMediaAuthCookie(req: Request, res: Response) {
  const isSecure = config.environment === 'production' || req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  const parts = [`${MEDIA_AUTH_COOKIE}=`, 'Path=/media', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createResetCode(): string {
  const bytes = randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) chars += RESET_ALPHABET[bytes[i] % RESET_ALPHABET.length];
  return `RST-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function hashResetCode(raw: unknown): string {
  const normalized = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  return normalized ? createHash('sha256').update(normalized).digest('hex') : '';
}

export function maskPhone(phone: string): string {
  const p = String(phone || '');
  return p.length >= 7 ? `${p.slice(0, 3)}****${p.slice(-4)}` : '****';
}
