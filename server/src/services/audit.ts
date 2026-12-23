import type { Request } from 'express';
import { queryOne, run } from '../db/connection';

const SITE_SETTINGS_KEY = 'site_config';
const ACTIVITY_THROTTLE_MS = 60_000;
const lastTouched = new Map<number, number>();

export interface SiteConfig {
  allowRegistration: boolean;
  maxDevicesPerUser: number;
  auditRetentionDays: number;
  siteNotice: string;
}

const DEFAULT_SITE_CONFIG: SiteConfig = {
  allowRegistration: true,
  maxDevicesPerUser: 0,
  auditRetentionDays: 90,
  siteNotice: '',
};

let currentSiteConfig: SiteConfig = { ...DEFAULT_SITE_CONFIG };

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : String(xff || '').split(',')[0];
  const raw = (first || req.ip || req.socket?.remoteAddress || '').trim();
  return raw.replace(/^::ffff:/, '').slice(0, 64) || 'unknown';
}

export function touchUserActivity(userId: number, req: Request): void {
  const now = Date.now();
  const prev = lastTouched.get(userId) || 0;
  if (now - prev < ACTIVITY_THROTTLE_MS) return;
  if (lastTouched.size > 512) lastTouched.clear();
  lastTouched.set(userId, now);
  try {
    run("UPDATE users SET last_active_at = datetime('now'), last_ip = ? WHERE id = ?", [getClientIp(req), userId]);
  } catch {}
}

export function recordAuditLog(params: {
  req?: Request;
  userId?: number | null;
  phone?: string | null;
  action: string;
  target?: string | null;
  detail?: unknown;
}): void {
  try {
    const ip = params.req ? getClientIp(params.req) : null;
    const ua = params.req ? String(params.req.headers['user-agent'] || '').slice(0, 220) : null;
    const detailText = params.detail === undefined || params.detail === null
      ? null
      : typeof params.detail === 'string'
        ? params.detail.slice(0, 500)
        : JSON.stringify(params.detail).slice(0, 500);
    run(
      'INSERT INTO audit_logs (user_id, phone, action, target, detail, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [params.userId ?? null, params.phone ?? null, params.action, params.target ?? null, detailText, ip, ua],
    );
  } catch {}
}

function clampInt(val: unknown, fb: number, min: number, max: number): number {
  const n = Number.parseInt(String(val), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
}

export function loadSiteConfigFromDb(): SiteConfig {
  try {
    const row = queryOne('SELECT value FROM app_settings WHERE key = ?', [SITE_SETTINGS_KEY]);
    if (row?.value) {
      const p = JSON.parse(String(row.value));
      currentSiteConfig = {
        allowRegistration: typeof p.allowRegistration === 'boolean' ? p.allowRegistration : DEFAULT_SITE_CONFIG.allowRegistration,
        maxDevicesPerUser: clampInt(p.maxDevicesPerUser, DEFAULT_SITE_CONFIG.maxDevicesPerUser, 0, 50),
        auditRetentionDays: clampInt(p.auditRetentionDays, DEFAULT_SITE_CONFIG.auditRetentionDays, 7, 365),
        siteNotice: typeof p.siteNotice === 'string' ? p.siteNotice.trim().slice(0, 300) : '',
      };
    }
  } catch {}
  return getSiteConfig();
}

export function getSiteConfig(): SiteConfig {
  return { ...currentSiteConfig };
}

export function updateSiteConfig(patch: Partial<SiteConfig>): SiteConfig {
  currentSiteConfig = {
    allowRegistration: typeof patch.allowRegistration === 'boolean' ? patch.allowRegistration : currentSiteConfig.allowRegistration,
    maxDevicesPerUser: patch.maxDevicesPerUser !== undefined ? clampInt(patch.maxDevicesPerUser, currentSiteConfig.maxDevicesPerUser, 0, 50) : currentSiteConfig.maxDevicesPerUser,
    auditRetentionDays: patch.auditRetentionDays !== undefined ? clampInt(patch.auditRetentionDays, currentSiteConfig.auditRetentionDays, 7, 365) : currentSiteConfig.auditRetentionDays,
    siteNotice: typeof patch.siteNotice === 'string' ? patch.siteNotice.trim().slice(0, 300) : currentSiteConfig.siteNotice,
  };
  run(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
    [SITE_SETTINGS_KEY, JSON.stringify(currentSiteConfig)],
  );
  return getSiteConfig();
}
