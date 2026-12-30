import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { config } from '../config';
import { queryAll, queryOne, run, transaction } from '../db/connection';
import { invalidateAuthCache, verifyBearerUser } from '../middleware/auth';
import { authLimiter, getRateLimitConfig, resetRateLimitCounters, updateRateLimitConfig } from '../middleware/rateLimit';
import { getSiteConfig, recordAuditLog, updateSiteConfig } from '../services/audit';
import { createResetCode, hashResetCode } from '../services/authTokens';
import { getMediaSourceMode, MediaSourceMode, rebuildCachedSubtitleIndex, setMediaSourceMode } from '../services/videoCache';
import { AuthRequest } from '../types';
import { createActivationToken, findInviteRecord } from './activation';

const router = Router();
const activationUrl = (token: string) => `${config.admin.appBaseUrl}/activate/${token}`;
const adminAudit = (req: AuthRequest, action: string, target?: string | null, detail?: unknown) =>
  recordAuditLog({ req, userId: req.user?.id ?? null, phone: req.user?.phone ?? 'admin_password', action, target, detail });

router.use((req: AuthRequest, res: Response, next: NextFunction) => {
  const bearer = verifyBearerUser(req);
  if (bearer && 'user' in bearer && bearer.user) {
    if (bearer.user.role === 'admin') {
      req.user = bearer.user;
      return next();
    }
    return res.status(403).json({ success: false, message: '需要管理员权限' });
  }
  return authLimiter(req, res, () => {
    if (!config.admin.password) return res.status(403).json({ success: false, message: '需要管理员权限' });
    const a = Buffer.from(String(req.body?.adminPassword || '')), b = Buffer.from(config.admin.password);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(403).json({ success: false, message: '管理员密码错误' });
    next();
  });
});

function parseTargetUser(req: Request, res: Response) {
  const uid = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(uid) || uid <= 0) { res.status(400).json({ success: false, message: '无效的用户 ID' }); return null; }
  const target = queryOne('SELECT id, phone, role, is_active FROM users WHERE id = ?', [uid]);
  if (!target) { res.status(404).json({ success: false, message: '用户不存在' }); return null; }
  return { uid, target };
}

router.get('/overview', (_req: Request, res: Response) => {
  const agg = queryOne(`SELECT
    (SELECT COUNT(*) FROM users) AS usersTotal,
    (SELECT COUNT(*) FROM users WHERE last_active_at >= datetime('now', '-1 day')) AS usersActive24h,
    (SELECT COUNT(*) FROM videos) AS videosTotal,
    (SELECT COUNT(*) FROM activation_links WHERE used_at IS NULL AND voided_at IS NULL) AS invitesUnused,
    (SELECT COUNT(*) FROM activation_links WHERE used_at IS NOT NULL) AS invitesUsed,
    (SELECT COUNT(*) FROM audit_logs) AS auditTotal`);
  res.json({
    success: true,
    data: {
      usersTotal: Number(agg?.usersTotal || 0), usersActive24h: Number(agg?.usersActive24h || 0),
      videosTotal: Number(agg?.videosTotal || 0), invitesUnused: Number(agg?.invitesUnused || 0),
      invitesUsed: Number(agg?.invitesUsed || 0), auditTotal: Number(agg?.auditTotal || 0),
      mediaSource: getMediaSourceMode(),
      rateLimit: getRateLimitConfig(),
      siteConfig: getSiteConfig(),
    },
  });
});

router.get('/users', (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  const where = q ? 'WHERE u.phone LIKE ? OR u.nickname LIKE ? OR u.name LIKE ? OR u.last_ip LIKE ?' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : [];
  const rows = queryAll(
    `SELECT u.id, u.phone, u.name, u.nickname, u.role, u.is_active, u.created_at, u.last_active_at, u.last_ip,
      COALESCE(dev.cnt, 0) AS device_count, dev.last_device,
      COALESCE(prog.studied, 0) AS studied_videos, COALESCE(prog.started, 0) AS started_videos,
      COALESCE(fav.cnt, 0) AS favorites_count, COALESCE(nb.cnt, 0) AS notebooks_count,
      COALESCE(rl.cnt, 0) AS review_count, COALESCE(nt.cnt, 0) AS notes_count
    FROM users u
    LEFT JOIN (
      SELECT user_id, COUNT(*) AS cnt,
        (SELECT d2.device_name FROM devices d2 WHERE d2.user_id = d1.user_id ORDER BY d2.last_seen DESC, d2.id DESC LIMIT 1) AS last_device
      FROM devices d1 GROUP BY user_id
    ) dev ON dev.user_id = u.id
    LEFT JOIN (SELECT user_id, SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END) AS studied, COUNT(*) AS started FROM user_progress GROUP BY user_id) prog ON prog.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS cnt FROM favorites GROUP BY user_id) fav ON fav.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS cnt FROM notebooks GROUP BY user_id) nb ON nb.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS cnt FROM review_logs GROUP BY user_id) rl ON rl.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS cnt FROM notes GROUP BY user_id) nt ON nt.user_id = u.id
    ${where} ORDER BY COALESCE(u.last_active_at, u.created_at) DESC, u.id DESC`,
    params,
  );
  res.json({ success: true, data: rows });
});

router.patch('/users/:id/status', (req: AuthRequest, res: Response) => {
  const found = parseTargetUser(req, res);
  if (!found) return;
  const { uid, target } = found;
  if (req.user && req.user.id === uid) return res.status(400).json({ success: false, message: '不能停用当前登录的管理员账号' });
  const active = req.body?.active === true;
  run(active ? 'UPDATE users SET is_active = 1 WHERE id = ?' : 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE id = ?', [uid]);
  const removed = active ? 0 : run('DELETE FROM devices WHERE user_id = ?', [uid]).changes;
  invalidateAuthCache(uid);
  adminAudit(req, 'admin.user_status_update', target.phone, { userId: uid, active, devicesRemoved: removed });
  res.json({ success: true, message: active ? '账号已启用' : '账号已停用并清除登录设备' });
});

router.post('/users/:id/kick-devices', (req: AuthRequest, res: Response) => {
  const found = parseTargetUser(req, res);
  if (!found) return;
  const { uid, target } = found;
  const removed = run('DELETE FROM devices WHERE user_id = ?', [uid]).changes;
  run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [uid]);
  invalidateAuthCache(uid);
  adminAudit(req, 'admin.user_kick_devices', target.phone, { userId: uid, devicesRemoved: removed });
  res.json({ success: true, devicesRemoved: removed, message: `已下线该用户的 ${removed} 台设备` });
});

router.post('/users/:id/reset-code', (req: AuthRequest, res: Response) => {
  const found = parseTargetUser(req, res);
  if (!found) return;
  const { uid, target } = found;
  const rawTtl = Number.parseInt(String(req.body?.ttlMinutes ?? 30), 10);
  const ttlMinutes = Number.isFinite(rawTtl) ? Math.min(1440, Math.max(5, rawTtl)) : 30;
  const code = createResetCode();
  const codeHash = hashResetCode(code);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString().replace('T', ' ').slice(0, 19);
  transaction(() => {
    run("UPDATE password_reset_codes SET voided_at = datetime('now') WHERE user_id = ? AND used_at IS NULL AND voided_at IS NULL", [uid]);
    run(
      'INSERT INTO password_reset_codes (user_id, code_hash, expires_at, created_by) VALUES (?, ?, ?, ?)',
      [uid, codeHash, expiresAt, req.user?.id ?? null],
    );
  });
  adminAudit(req, 'admin.user_reset_code_create', target.phone, { userId: uid, ttlMinutes, expiresAt });
  res.json({
    success: true,
    data: { code, phone: target.phone, ttlMinutes, expiresAt },
    message: `已生成一次性重置码（${ttlMinutes} 分钟内有效）`,
  });
});

router.get('/invites', (req: Request, res: Response) => {
  const status = String(req.query.status || 'all');
  const q = String(req.query.q || '').trim();
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '30'), 10) || 30));
  const conds: string[] = [];
  const params: any[] = [];
  if (status === 'unused') conds.push('a.used_at IS NULL AND a.voided_at IS NULL');
  else if (status === 'used') conds.push('a.used_at IS NOT NULL');
  else if (status === 'voided') conds.push('a.voided_at IS NOT NULL');
  if (q) { conds.push('(a.token LIKE ? OR COALESCE(u.phone, a.phone) LIKE ? OR u.nickname LIKE ? OR u.name LIKE ? OR COALESCE(a.used_ip, u.last_ip) LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const total = Number(queryOne(`SELECT COUNT(*) as c FROM activation_links a LEFT JOIN users u ON u.id = a.user_id ${where}`, params)?.c || 0);
  const rows = queryAll(
    `SELECT a.id, a.token, a.user_id, COALESCE(u.phone, a.phone) AS phone, u.name, u.nickname, u.email, u.is_active AS user_active,
            u.last_ip, u.last_active_at, a.used_ip, a.used_device, a.used_user_agent, a.used_at, a.voided_at, a.created_at
     FROM activation_links a LEFT JOIN users u ON u.id = a.user_id
     ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  ).map((r) => ({ ...r, status: r.used_at ? 'used' : r.voided_at ? 'voided' : 'unused' }));
  res.json({ success: true, data: { items: rows, total, page, limit } });
});

router.get('/audit-logs', (req: Request, res: Response) => {
  const action = String(req.query.action || '').trim();
  const q = String(req.query.q || '').trim();
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '30'), 10) || 30));
  const conds: string[] = [];
  const params: any[] = [];
  if (action && action !== 'all') { conds.push('action LIKE ?'); params.push(`${action}%`); }
  if (q) { conds.push('(phone LIKE ? OR ip LIKE ? OR target LIKE ? OR detail LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const total = Number(queryOne(`SELECT COUNT(*) as c FROM audit_logs ${where}`, params)?.c || 0);
  const items = queryAll(
    `SELECT id, user_id, phone, action, target, detail, ip, user_agent, created_at FROM audit_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  res.json({ success: true, data: { items, total, page, limit } });
});

router.post('/audit-logs/prune', (req: AuthRequest, res: Response) => {
  const days = Math.min(365, Math.max(1, Number.parseInt(String(req.body?.days ?? getSiteConfig().auditRetentionDays), 10) || 90));
  const info = run("DELETE FROM audit_logs WHERE created_at < datetime('now', ?)", [`-${days} days`]);
  adminAudit(req, 'admin.audit_prune', null, { days, deleted: info.changes });
  res.json({ success: true, deleted: info.changes, message: `已清理 ${days} 天前的 ${info.changes} 条审计日志` });
});

router.get('/rate-limit', (_req: Request, res: Response) => res.json({ success: true, data: getRateLimitConfig() }));
router.put('/rate-limit', (req: AuthRequest, res: Response) => {
  const b = req.body || {};
  const next = updateRateLimitConfig({
    enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
    apiWindowSec: b.apiWindowSec, apiMax: b.apiMax, authWindowSec: b.authWindowSec, authMax: b.authMax,
    authSkipSuccess: typeof b.authSkipSuccess === 'boolean' ? b.authSkipSuccess : undefined,
  });
  adminAudit(req, 'admin.rate_limit_update', null, next);
  res.json({ success: true, data: next, message: '限流策略已保存并实时生效' });
});
router.post('/rate-limit/reset', (req: AuthRequest, res: Response) => {
  resetRateLimitCounters();
  adminAudit(req, 'admin.rate_limit_reset');
  res.json({ success: true, message: '已重置所有限流计数桶' });
});

router.get('/site-config', (_req: Request, res: Response) => res.json({ success: true, data: getSiteConfig() }));
router.put('/site-config', (req: AuthRequest, res: Response) => {
  const b = req.body || {};
  const next = updateSiteConfig({
    allowRegistration: typeof b.allowRegistration === 'boolean' ? b.allowRegistration : undefined,
    maxDevicesPerUser: b.maxDevicesPerUser,
    auditRetentionDays: b.auditRetentionDays,
    siteNotice: typeof b.siteNotice === 'string' ? b.siteNotice : undefined,
  });
  adminAudit(req, 'admin.site_config_update', null, next);
  res.json({ success: true, data: next, message: '站点配置已保存并实时生效' });
});

router.post('/generate-link', (req: AuthRequest, res: Response) => {
  const phone = String(req.body?.phone || '').trim();
  if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, message: '手机号格式不正确' });
  if (queryOne('SELECT id FROM users WHERE phone = ?', [phone])) return res.status(409).json({ success: false, message: '该手机号已注册' });
  const password = randomBytes(6).toString('base64url').slice(0, 8);
  const token = createActivationToken();
  transaction(() => {
    const uid = run('INSERT INTO users (phone, password, is_active) VALUES (?, ?, 0)', [phone, bcrypt.hashSync(password, 10)]).lastInsertRowid;
    run('INSERT INTO activation_links (token, user_id, phone, initial_password) VALUES (?, ?, ?, ?)', [token, uid, phone, password]);
  });
  adminAudit(req, 'admin.invite_generate', token, { phone, count: 1 });
  res.json({ success: true, code: token, link: activationUrl(token), phone, password });
});

function generateBatchCodes(req: AuthRequest, res: Response) {
  const count = Number.parseInt(String(req.body?.count ?? 1), 10);
  if (!Number.isInteger(count) || count < 1 || count > 500) return res.status(400).json({ success: false, message: '生成数量必须为 1 到 500' });
  const codes: string[] = [], links: string[] = [];
  transaction(() => {
    for (let i = 0; i < count; i++) {
      const code = createActivationToken();
      run('INSERT INTO activation_links (token) VALUES (?)', [code]);
      codes.push(code); links.push(activationUrl(code));
    }
  });
  adminAudit(req, 'admin.invite_generate', codes[0], { count });
  res.json({ success: true, codes, links });
}
router.post('/generate-codes', generateBatchCodes);
router.post('/batch-generate', generateBatchCodes);

router.post('/disable-user', (req: AuthRequest, res: Response) => {
  const link = findInviteRecord(req.body?.code ?? req.body?.link);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (!link.user_id || !link.used_at) return res.status(409).json({ success: false, message: '该注册码尚未激活账号' });
  const active = req.body?.active === true;
  run(active ? 'UPDATE users SET is_active = 1 WHERE id = ?' : 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE id = ?', [link.user_id]);
  const devicesRemoved = active ? 0 : run('DELETE FROM devices WHERE user_id = ?', [link.user_id]).changes;
  invalidateAuthCache(link.user_id);
  adminAudit(req, 'admin.user_status_update', link.phone, { userId: link.user_id, active, devicesRemoved });
  res.json({ success: true, phone: link.phone, action: active ? 'enabled' : 'disabled', devicesRemoved, message: active ? '账号已恢复' : '账号已停用，已移除登录设备' });
});

router.post('/void-link', (req: AuthRequest, res: Response) => {
  const link = findInviteRecord(req.body?.code ?? req.body?.link);
  if (!link) return res.status(404).json({ success: false, message: '注册码无效' });
  if (link.used_at) return res.status(409).json({ success: false, message: '已使用的注册码不能作废' });
  run("UPDATE activation_links SET voided_at = datetime('now'), initial_password = NULL, user_id = NULL WHERE id = ?", [link.id]);
  if (link.user_id) run('DELETE FROM users WHERE id = ? AND is_active = 0', [link.user_id]);
  adminAudit(req, 'admin.invite_void', link.token);
  res.json({ success: true, message: '注册码已作废' });
});

router.post('/rebuild-subtitle-index', (req: AuthRequest, res: Response) => {
  const { videosProcessed, subtitlesIndexed } = rebuildCachedSubtitleIndex();
  adminAudit(req, 'admin.rebuild_index', null, { videosProcessed, subtitlesIndexed });
  res.json({ success: true, videos_processed: videosProcessed, subtitles_indexed: subtitlesIndexed });
});

router.get('/media-source', (_req: Request, res: Response) => res.json({ success: true, mode: getMediaSourceMode() }));
router.put('/media-source', (req: AuthRequest, res: Response) => {
  const mode = String(req.body?.mode || '').toLowerCase() as MediaSourceMode;
  if (!['cdn', 'local', 'local-first'].includes(mode)) return res.status(400).json({ success: false, message: 'mode 必须为 cdn、local 或 local-first' });
  const applied = setMediaSourceMode(mode);
  adminAudit(req, 'admin.media_source_update', applied);
  res.json({ success: true, mode: applied });
});

export default router;
