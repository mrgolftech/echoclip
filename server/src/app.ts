// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { config } from './config';
import { initDatabase } from './db/connection';
import { getMediaSourceMode } from './services/videoCache';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiLimiter, loadRateLimitConfigFromDb } from './middleware/rateLimit';
import { loadSiteConfigFromDb } from './services/audit';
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
  if (req.url.startsWith('/api-proxy/')) req.url = req.url.slice('/api-proxy'.length);
  next();
});

// Lightweight zero-dep gzip compression for JSON/text responses > 1KB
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
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.removeHeader('Content-Length');
    return origSend(zlib.gzipSync(buf, { level: 4 }));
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
  skip: (req) => req.path.startsWith('/api/activate/'),
}));
app.use(express.json({ limit: config.jsonBodyLimit }));

app.use('/api/', apiLimiter);
app.use('/media', express.static(config.media.path, { maxAge: '7d' }));

app.use('/api/videos', videosRouter);
app.use('/api/search', searchRouter);
app.use('/api/auth', authRouter);
app.use('/api/user', userRouter);
app.use('/api/vocab', vocabRouter);
app.use('/api/notes', notesRouter);
app.use('/api/dict', dictRouter);
app.use('/api/activate', activationRouter);
app.use('/api/admin', adminRouter);
app.get('/api/health', (_req, res) => res.json({ success: true, message: 'Server is running', mediaSource: getMediaSourceMode() }));

const webDistDir = config.web.distDir;
const webIndexHtml = path.join(webDistDir, 'index.html');
const hasWebIndex = fs.existsSync(webIndexHtml);
app.use(express.static(webDistDir, {
  index: false,
  maxAge: '7d',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
    else if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/media/')) return next();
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
  return app;
}
export default app;
