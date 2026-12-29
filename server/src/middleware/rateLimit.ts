import { Request, Response, NextFunction, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config';
import { queryOne, run } from '../db/connection';

const SETTINGS_KEY = 'rate_limit';

export interface RateLimitSettings {
  enabled: boolean;
  apiWindowSec: number;
  apiMax: number;
  authWindowSec: number;
  authMax: number;
  authSkipSuccess: boolean;
}

const DEFAULT_SETTINGS: RateLimitSettings = {
  enabled: true,
  apiWindowSec: Math.max(10, Math.round(config.rateLimit.windowMs / 1000)),
  apiMax: Math.max(20, config.rateLimit.max),
  authWindowSec: 900,
  authMax: 20,
  authSkipSuccess: true,
};

let current: RateLimitSettings = { ...DEFAULT_SETTINGS };
let apiHandler: RequestHandler = buildApiLimiter(current);
let authHandler: RequestHandler = buildAuthLimiter(current);

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(val), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalize(raw: Partial<RateLimitSettings>, base: RateLimitSettings = DEFAULT_SETTINGS): RateLimitSettings {
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    apiWindowSec: clampInt(raw.apiWindowSec, base.apiWindowSec, 10, 86400),
    apiMax: clampInt(raw.apiMax, base.apiMax, 20, 100000),
    authWindowSec: clampInt(raw.authWindowSec, base.authWindowSec, 60, 86400),
    authMax: clampInt(raw.authMax, base.authMax, 3, 500),
    authSkipSuccess: typeof raw.authSkipSuccess === 'boolean' ? raw.authSkipSuccess : base.authSkipSuccess,
  };
}

function buildApiLimiter(cfg: RateLimitSettings): RequestHandler {
  return rateLimit({
    windowMs: cfg.apiWindowSec * 1000,
    max: cfg.apiMax,
    message: { success: false, message: '请求过于频繁，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { creationStack: false },
    skip: (req) =>
      req.path === '/health' ||
      req.path.startsWith('/dict/audio') ||
      req.path.startsWith('/admin') ||
      req.path === '/auth/login' ||
      req.path === '/auth/register' ||
      req.path === '/auth/verify-reset-code' ||
      req.path === '/auth/reset-password' ||
      req.path.startsWith('/activate/'),
  });
}

function buildAuthLimiter(cfg: RateLimitSettings): RequestHandler {
  return rateLimit({
    windowMs: cfg.authWindowSec * 1000,
    max: cfg.authMax,
    skipSuccessfulRequests: cfg.authSkipSuccess,
    message: { success: false, message: '登录尝试过于频繁，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { creationStack: false },
  });
}

function rebuildHandlers() {
  apiHandler = buildApiLimiter(current);
  authHandler = buildAuthLimiter(current);
}

export function loadRateLimitConfigFromDb(): RateLimitSettings {
  try {
    const row = queryOne('SELECT value FROM app_settings WHERE key = ?', [SETTINGS_KEY]);
    if (row?.value) {
      current = normalize(JSON.parse(String(row.value)), DEFAULT_SETTINGS);
      rebuildHandlers();
    }
  } catch {}
  return getRateLimitConfig();
}

export function getRateLimitConfig(): RateLimitSettings {
  return { ...current };
}

export function updateRateLimitConfig(patch: Partial<RateLimitSettings>): RateLimitSettings {
  current = normalize(patch, current);
  run(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
    [SETTINGS_KEY, JSON.stringify(current)],
  );
  rebuildHandlers();
  return getRateLimitConfig();
}

export function resetRateLimitCounters(): void {
  rebuildHandlers();
}

export const apiLimiter: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (!current.enabled) return next();
  return apiHandler(req, res, next);
};

export const authLimiter: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (!current.enabled) return next();
  return authHandler(req, res, next);
};
