import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const projectRoot = path.resolve(__dirname, '..', '..');
const dataRoot = path.join(projectRoot, 'data');
const contentPath = process.env.CONTENT_PATH || path.join(dataRoot, 'content');
const env = process.env.NODE_ENV || 'development';
const appBaseUrl = (process.env.APP_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const corsList = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const prodOrigin = (() => { try { return new URL(appBaseUrl).origin; } catch { return ''; } })();
const tp = process.env.TRUST_PROXY || 'false';
const mediaSrc = (process.env.MEDIA_SOURCE || '').toLowerCase();

export const config = {
  environment: env,
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  jwt: { secret: process.env.JWT_SECRET || 'dev-secret-change-in-production', expiresIn: process.env.JWT_EXPIRES_IN || '7d' },
  admin: { password: process.env.ADMIN_PASSWORD || '', appBaseUrl },
  database: { path: process.env.DATABASE_PATH || path.join(dataRoot, 'biubiu.db') },
  content: { path: contentPath },
  web: { distDir: process.env.WEB_DIST_DIR || path.join(projectRoot, 'app', 'dist') },
  rateLimit: { windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), max: parseInt(process.env.RATE_LIMIT_MAX || '1500', 10) },
  cors: { origins: corsList.length ? corsList : (env === 'production' && prodOrigin ? [prodOrigin] : []) },
  trustProxy: tp === 'true' ? true : /^\d+$/.test(tp) ? Number.parseInt(tp, 10) : false,
  jsonBodyLimit: process.env.JSON_BODY_LIMIT || '256kb',
  media: {
    path: process.env.MEDIA_PATH || path.join(contentPath, 'courses'),
    source: (['cdn', 'local', 'local-first'].includes(mediaSrc) ? mediaSrc : 'cdn') as 'cdn' | 'local' | 'local-first',
  },
  dict: { audioCacheDir: process.env.DICT_AUDIO_CACHE_DIR || path.join(dataRoot, 'dict-audio') },
};

export function validateConfig() {
  if (config.environment !== 'production') return;
  const bad = new Set(['dev-secret-change-in-production', 'your-secret-key-change-in-production']);
  if (bad.has(config.jwt.secret) || config.jwt.secret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters in production');
  if (!process.env.APP_BASE_URL) throw new Error('APP_BASE_URL must be set in production');
  if (config.admin.password && (config.admin.password === 'replace-with-a-strong-admin-password' || config.admin.password.length < 12)) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters when admin APIs are enabled');
  }
}
