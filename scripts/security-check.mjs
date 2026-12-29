import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const errors = [];
const check = (name, fn) => {
  try { fn(); console.log(`PASS [static] ${name}`); }
  catch (err) { errors.push(`[static] ${name}: ${err.message}`); console.error(`FAIL [static] ${name}: ${err.message}`); }
};

function runStaticChecks() {
  const appTs = read('server/src/app.ts');
  const publicApiMounts = new Set(['/api/auth', '/api/activate']);
  const protectedRouters = {
    '/api/videos': 'server/src/routes/videos.ts',
    '/api/search': 'server/src/routes/search.ts',
    '/api/vocab': 'server/src/routes/vocab.ts',
    '/api/dict': 'server/src/routes/dict.ts',
    '/api/notes': 'server/src/routes/notes.ts',
    '/api/user': 'server/src/routes/user.ts',
    '/api/admin': 'server/src/routes/admin.ts',
  };

  check('All /api/* mounts are classified', () => {
    const mounts = [...appTs.matchAll(/app\.use\(\s*['"](\/api\/[^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(mounts.length > 0, 'No /api/* mounts found');
    for (const m of mounts) {
      assert.ok(publicApiMounts.has(m) || m in protectedRouters, `Unclassified API mount: ${m}`);
    }
  });

  for (const [mount, file] of Object.entries(protectedRouters)) {
    check(`${mount} enforces router-level auth`, () => {
      const src = read(file);
      if (mount === '/api/admin') {
        assert.match(src, /verifyBearerUser[\s\S]*role === 'admin'/, 'Missing admin role check');
        assert.match(src, /authLimiter\(/, 'Missing authLimiter on admin fallback');
      } else {
        assert.match(src, /router\.use\(\s*authMiddleware\s*\)/, `Missing router.use(authMiddleware) in ${file}`);
      }
    });
  }

  check('/media uses mediaAuthMiddleware and private cache', () => {
    assert.match(appTs, /app\.use\(\s*['"]\/media['"]\s*,\s*mediaAuthMiddleware\s*,/);
    assert.match(appTs, /private,\s*max-age=/);
  });

  check('/api/site-notice requires auth and hides allowRegistration', () => {
    assert.match(appTs, /app\.get\(\s*['"]\/api\/site-notice['"]\s*,\s*authMiddleware\s*,/);
    const line = appTs.split('\n').find((l) => l.includes('/api/site-notice')) || '';
    assert.doesNotMatch(line, /allowRegistration/);
  });

  check('Security headers and robots.txt configured', () => {
    assert.match(appTs, /Content-Security-Policy/);
    assert.match(appTs, /X-Robots-Tag/);
    assert.match(appTs, /Cross-Origin-Opener-Policy/);
    assert.match(appTs, /Cross-Origin-Resource-Policy/);
    const robots = read('app/public/robots.txt');
    assert.match(robots, /Disallow:\s*\//);
  });

  check('Health endpoint stays minimal ({ ok: true })', () => {
    const line = appTs.split('\n').find((l) => l.includes('/api/health')) || '';
    assert.match(line, /res\.json\(\{\s*ok:\s*true\s*\}\)/);
    assert.doesNotMatch(line, /mediaSource|message|count|version/i);
  });

  check('SPA fallback rejects dotfiles and missing static assets', () => {
    assert.match(appTs, /STATIC_EXT_RE/);
    assert.match(appTs, /startsWith\('\/\.'\)/);
  });

  check('No plaintext initial_password or phone leak in activation.ts', () => {
    const src = read('server/src/routes/activation.ts');
    assert.doesNotMatch(src, /password\s*:\s*link\.initial_password/);
    assert.doesNotMatch(src, /res\.json\(\{[^}]*link\.phone/);
    assert.match(src, /router\.get\(\s*['"]\/:token['"]\s*,\s*authLimiter/);
    assert.match(src, /router\.post\(\s*['"]\/:token['"]\s*,\s*authLimiter/);
  });

  check('No invite-based password reset in auth.ts', () => {
    const src = read('server/src/routes/auth.ts');
    assert.doesNotMatch(src, /verify-link|reset-by-link/);
    assert.match(src, /router\.post\(\s*['"]\/verify-reset-code['"]\s*,\s*authLimiter/);
    assert.match(src, /router\.post\(\s*['"]\/reset-password['"]\s*,\s*authLimiter/);
  });

  check('No public Cache-Control on authenticated payloads', () => {
    assert.doesNotMatch(read('server/src/services/videoCache.ts'), /Cache-Control['"],\s*['"]public/);
    assert.doesNotMatch(read('server/src/routes/dict.ts'), /Cache-Control['"],\s*['"]public/);
  });

  check('No include_transcript bulk dump in videos.ts', () => {
    assert.doesNotMatch(read('server/src/routes/videos.ts'), /include_transcript/);
  });

  check('No demo backdoor reintroduced in app shell', () => {
    assert.doesNotMatch(read('app/src/App.jsx'), /\/demo|DemoExperience/);
    assert.doesNotMatch(read('app/src/config/app-contract.js'), /['"]\/demo['"]/);
  });
}

async function runHttpChecks() {
  const tmpDb = path.join(os.tmpdir(), `echoclip-sec-${process.pid}-${Date.now()}.db`);
  process.env.DATABASE_PATH = tmpDb;
  const require = createRequire(import.meta.url);
  const bcrypt = require(path.join(root, 'server/node_modules/bcryptjs'));
  const jwt = require(path.join(root, 'server/node_modules/jsonwebtoken'));
  const { config } = require(path.join(root, 'server/dist/config'));
  const { startApp } = require(path.join(root, 'server/dist/app'));
  const { closeDatabase, run } = require(path.join(root, 'server/dist/db/connection'));
  const { hashResetCode } = require(path.join(root, 'server/dist/services/authTokens'));

  const server = http.createServer(await startApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const reqCheck = async (name, method, urlPath, expected, opts = {}) => {
    try {
      const res = await fetch(base + urlPath, { method, ...opts });
      assert.equal(res.status, expected, `got ${res.status}, expected ${expected}`);
      console.log(`PASS [http] ${name} (${res.status})`);
      return res;
    } catch (err) {
      errors.push(`[http] ${name}: ${err.message}`);
      console.error(`FAIL [http] ${name}: ${err.message}`);
      return null;
    }
  };

  try {
    const hash = bcrypt.hashSync('InitPass123', 10);
    const uid = run("INSERT INTO users (phone, password, role, is_active, token_version) VALUES ('13800000001', ?, 'user', 1, 0)", [hash]).lastInsertRowid;
    const aid = run("INSERT INTO users (phone, password, role, is_active, token_version) VALUES ('13800000002', ?, 'admin', 1, 0)", [hash]).lastInsertRowid;
    run("INSERT INTO activation_links (token, user_id, phone, initial_password) VALUES ('ECHO-TEST-BIND', ?, '13800000001', 'InitPass123')", [uid]);
    run("INSERT INTO password_reset_codes (user_id, code_hash, expires_at) VALUES (?, ?, datetime('now', '-5 minutes'))", [uid, hashResetCode('RST-EXPD-0000-0001')]);
    const adminTok = jwt.sign({ id: aid, phone: '13800000002', role: 'admin', tokenVersion: 0 }, config.jwt.secret);

    const hRes = await reqCheck('GET /api/health public + minimal + security headers', 'GET', '/api/health', 200);
    if (hRes) {
      assert.ok(hRes.headers.get('content-security-policy'), 'Missing CSP header');
      assert.equal(hRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(hRes.headers.get('cross-origin-opener-policy'), 'same-origin');
      assert.equal(hRes.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.deepEqual(await hRes.json(), { ok: true });
    }
    for (const p of ['/.env', '/.git/HEAD', '/.well-known/security.txt', '/sitemap.xml', '/assets/missing.js']) {
      await reqCheck(`GET ${p} returns 404 (no SPA fallback leak)`, 'GET', p, 404);
    }

    const unauth = [
      ['GET', '/api/videos'], ['GET', '/api-proxy/api/videos'], ['GET', '/api/videos/episode/1'],
      ['GET', '/api/videos/1'], ['GET', '/api/search?q=hello'], ['GET', '/api/search/clip?episode=1&index=0'],
      ['GET', '/api/search/clips?q=hello'], ['GET', '/api/vocab/occurrences?word=hello'],
      ['GET', '/api/vocab/hot-expressions'], ['POST', '/api/dict/lookup'], ['POST', '/api/dict/words'],
      ['GET', '/api/dict/audio?word=hello'], ['GET', '/api/site-notice'],
      ['GET', '/media/0001/cover-custom.webp'], ['GET', '/api/user/stats'], ['GET', '/api/notes/1'],
    ];
    for (const [m, p] of unauth) await reqCheck(`${m} ${p} requires auth`, m, p, 401);
    await reqCheck('GET /api/admin/overview denies unauth', 'GET', '/api/admin/overview', 403);
    await reqCheck('POST /api/auth/verify-link removed', 'POST', '/api/auth/verify-link', 404, { headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await reqCheck('POST /api/auth/reset-by-link removed', 'POST', '/api/auth/reset-by-link', 404, { headers: { 'Content-Type': 'application/json' }, body: '{}' });

    const actRes = await reqCheck('GET /api/activate/:token hides secrets', 'GET', '/api/activate/ECHO-TEST-BIND', 200);
    if (actRes) {
      const body = await actRes.json();
      assert.equal(body.phone, undefined, 'Must not leak phone');
      assert.equal(body.password, undefined, 'Must not leak password');
      assert.equal(body.initial_password, undefined, 'Must not leak initial_password');
    }
    await reqCheck('POST /api/activate/:token bound requires password', 'POST', '/api/activate/ECHO-TEST-BIND', 400, { headers: { 'Content-Type': 'application/json' }, body: '{}' });

    const loginRes = await reqCheck('POST /api/auth/login sets HttpOnly media cookie', 'POST', '/api/auth/login', 200, {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '13800000001', password: 'InitPass123' }),
    });
    const setCookie = loginRes?.headers.get('set-cookie') || '';
    assert.match(setCookie, /ec_media_auth=.*HttpOnly.*SameSite=Lax/i, 'Missing HttpOnly media cookie');
    const cookiePair = setCookie.split(';')[0];
    const loginBody = loginRes ? await loginRes.json() : {};
    const userTok = loginBody?.data?.token || '';

    const vRes = await reqCheck('GET /api/videos authed returns private cache', 'GET', '/api/videos', 200, { headers: { Authorization: `Bearer ${userTok}` } });
    if (vRes) assert.match(vRes.headers.get('cache-control') || '', /private/i);
    const snRes = await reqCheck('GET /api/site-notice authed hides allowRegistration', 'GET', '/api/site-notice', 200, { headers: { Authorization: `Bearer ${userTok}` } });
    if (snRes) assert.equal((await snRes.json())?.data?.allowRegistration, undefined);

    await reqCheck('GET /media passes auth with valid cookie (404 missing file)', 'GET', '/media/9999/none.webp', 404, { headers: { Cookie: cookiePair } });
    await reqCheck('GET /media rejects bad cookie', 'GET', '/media/9999/none.webp', 401, { headers: { Cookie: 'ec_media_auth=bad' } });

    const rcRes = await reqCheck('Admin issues one-time reset code', 'POST', `/api/admin/users/${uid}/reset-code`, 200, {
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttlMinutes: 15 }),
    });
    const resetCode = rcRes ? (await rcRes.json())?.data?.code : '';
    await reqCheck('Invite code rejected by verify-reset-code', 'POST', '/api/auth/verify-reset-code', 404, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'ECHO-TEST-BIND' }) });
    await reqCheck('Expired reset code rejected', 'POST', '/api/auth/verify-reset-code', 404, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'RST-EXPD-0000-0001' }) });
    await reqCheck('Valid reset code verified', 'POST', '/api/auth/verify-reset-code', 200, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: resetCode }) });
    await reqCheck('Password reset succeeds once', 'POST', '/api/auth/reset-password', 200, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: resetCode, newPassword: 'NewPass456' }) });
    await reqCheck('Reset code replay rejected', 'POST', '/api/auth/reset-password', 404, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: resetCode, newPassword: 'NewPass789' }) });
    await reqCheck('Old media cookie revoked after password reset', 'GET', '/media/9999/none.webp', 401, { headers: { Cookie: cookiePair } });
    const outRes = await reqCheck('Logout clears media cookie', 'POST', '/api/auth/logout', 200);
    if (outRes) assert.match(outRes.headers.get('set-cookie') || '', /Max-Age=0/i);
  } finally {
    server.close();
    closeDatabase();
    for (const suf of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suf, { force: true });
  }
}

runStaticChecks();
await runHttpChecks();
if (errors.length) {
  console.error(`\nSecurity check FAILED (${errors.length} issue(s)):\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log('\nALL SECURITY CHECKS PASSED.');
