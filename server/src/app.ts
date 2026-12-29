// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { config } from './config';
import { initDatabase } from './db/connection';
import { warmVideoCache } from './services/videoCache';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authMiddleware, mediaAuthMiddleware } from './middleware/auth';
import { apiLimiter, loadRateLimitConfigFromDb } from './middleware/rateLimit';
import { getSiteConfig, loadSiteConfigFromDb } from './services/audit';
import videosRouter from './routes/videos';
import searchRouter from './routes/search';
import authRouter from './routes/auth';
import userRouter from './routes/user';
import vocabRouter from './routes/vocab';
import notesRouter from './routes/notes';
import dictRouter from './routes/dict';
import activationRouter from './routes/activation';
import adminRouter from './routes/admin';

const app = express();
app.disable('x-powered-by');
if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http://127.0.0.1:*; media-src 'self' blob: https: http://127.0.0.1:*; connect-src 'self' https: http://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  );
  if (req.url.startsWith('/api-proxy/')) req.url = req.url.slice('/api-proxy'.length);
  next();
});

// Lightweight zero-dep async gzip compression for uncached JSON/text responses > 1KB
app.use((req, res, next) => {
  const ae = String(req.headers['accept-encoding'] || '');
  if (!ae.includes('gzip') || req.path.startsWith('/media/')) return next();
  const origSend = res.send.bind(res);
  res.send = ((body: any) => {
    if (res.getHeader('Content-Encoding') || body == null) return origSend(body);
    const ct = String(res.getHeader('Content-Type') || '');
    if (ct && !/json|text|javascript|svg|xml/i.test(ct)) return origSend(body);
    const buf = Buffer.isBuffer(body) ? body : typeof body === 'string' ? Buffer.from(body) : null;
    if (!buf || buf.length < 1024) return origSend(body);
    zlib.gzip(buf, { level: 4 }, (err, compressed) => {
      if (res.headersSent) return;
      if (err) { origSend(buf); return; }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      origSend(compressed);
    });
    return res;
  }) as any;
  next();
});

app.use(cors({
  origin(origin, cb) {
    if (!origin || !config.cors.origins.length || config.cors.origins.includes(origin)) return cb(null, true);
    cb(Object.assign(new Error('请求来源不允许'), { statusCode: 403 }));
  },
}));
app.use(morgan(config.environment === 'production' ? 'combined' : 'dev', {
  skip: (req) =>
    req.path.startsWith('/api/activate/') ||
    req.path === '/api/auth/reset-password' ||
    req.path === '/api/auth/verify-reset-code',
}));
app.use(express.json({ limit: config.jsonBodyLimit }));

app.use('/api/', apiLimiter);
app.use('/media', mediaAuthMiddleware, express.static(config.media.path, {
  maxAge: '7d',
  setHeaders(res) { res.setHeader('Cache-Control', 'private, max-age=604800'); },
}));

app.use('/api/videos', videosRouter);
app.use('/api/search', searchRouter);
app.use('/api/auth', authRouter);
app.use('/api/user', userRouter);
app.use('/api/vocab', vocabRouter);
app.use('/api/notes', notesRouter);
app.use('/api/dict', dictRouter);
app.use('/api/activate', activationRouter);
app.use('/api/admin', adminRouter);
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/site-notice', authMiddleware, (_req, res) => { const s = getSiteConfig(); res.json({ success: true, data: { siteNotice: s.siteNotice } }); });

const webDistDir = config.web.distDir;
const webIndexHtml = path.join(webDistDir, 'index.html');
const hasWebIndex = fs.existsSync(webIndexHtml);
const PRECOMP_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
};
const precompCache = new Map<string, { br: boolean; gz: boolean; mime: string }>();

app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.path.startsWith('/assets/')) return next();
  const ext = path.extname(req.path);
  const mime = PRECOMP_MIME[ext];
  if (!mime) return next();
  let entry = precompCache.get(req.path);
  if (!entry) {
    const clean = path.posix.normalize(req.path).replace(/^\/+/, '');
    if (clean.includes('..')) return next();
    const abs = path.join(webDistDir, clean);
    entry = { br: fs.existsSync(abs + '.br'), gz: fs.existsSync(abs + '.gz'), mime };
    if (precompCache.size < 256) precompCache.set(req.path, entry);
  }
  const ae = String(req.headers['accept-encoding'] || '');
  if (entry.br && ae.includes('br')) {
    req.url = req.url.replace(req.path, req.path + '.br');
    res.setHeader('Content-Encoding', 'br');
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('Vary', 'Accept-Encoding');
  } else if (entry.gz && ae.includes('gzip')) {
    req.url = req.url.replace(req.path, req.path + '.gz');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('Vary', 'Accept-Encoding');
  }
  next();
});

app.use(express.static(webDistDir, {
  index: false,
  maxAge: '7d',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.br') || filePath.endsWith('.gz')) {
      const baseExt = path.extname(filePath.slice(0, filePath.lastIndexOf('.')));
      if (PRECOMP_MIME[baseExt]) res.setHeader('Content-Type', PRECOMP_MIME[baseExt]);
    }
    if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('app-shell-manifest.json')) res.setHeader('Cache-Control', 'no-cache');
    else if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));
const STATIC_EXT_RE = /\.(?:js|mjs|css|map|json|xml|txt|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|eot|mp3|mp4|wav|m4a|srt|vtt|webmanifest)$/i;
app.get('*', (req, res, next) => {
  const p = req.path || '';
  if (
    p.startsWith('/api/') ||
    p === '/api' ||
    p.startsWith('/media/') ||
    p.startsWith('/__echoclip_offline__/') ||
    p.startsWith('/.') ||
    p.includes('/.') ||
    STATIC_EXT_RE.test(p)
  ) return next();
  if (hasWebIndex || fs.existsSync(webIndexHtml)) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(webIndexHtml);
  }
  next();
});

app.use(notFoundHandler);
app.use(errorHandler);

export async function startApp() {
  await initDatabase();
  loadRateLimitConfigFromDb();
  loadSiteConfigFromDb();
  setImmediate(() => { try { warmVideoCache(); } catch {} });
  return app;
}
export default app;
