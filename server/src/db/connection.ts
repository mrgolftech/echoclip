import { DatabaseSync, StatementSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import { config } from '../config';

let db: DatabaseSync | null = null;
let txDepth = 0;
const stmtCache = new Map<string, StatementSync>();
const videoListeners = new Set<() => void>();

export function onVideosChanged(fn: () => void) {
  videoListeners.add(fn);
  return () => videoListeners.delete(fn);
}
const notifyVideos = () => { for (const fn of videoListeners) fn(); };

function getStmt(sql: string): StatementSync {
  const d = getDatabase();
  let s = stmtCache.get(sql);
  if (!s) {
    s = d.prepare(sql);
    if (stmtCache.size < 256) stmtCache.set(sql, s);
  }
  return s;
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT UNIQUE NOT NULL, password TEXT NOT NULL, name TEXT, nickname TEXT, email TEXT, avatar TEXT, is_active INTEGER NOT NULL DEFAULT 1, token_version INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS videos (id INTEGER PRIMARY KEY AUTOINCREMENT, episode INTEGER UNIQUE NOT NULL, original_id TEXT, title TEXT NOT NULL, author TEXT, duration TEXT, category TEXT, level TEXT, accent TEXT, gender TEXT, cover_url TEXT, video_url TEXT, audio_url TEXT, youtube_url TEXT, has_deep_reading INTEGER DEFAULT 0, transcript TEXT, vocab TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS favorites (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, video_id INTEGER, item_type TEXT NOT NULL DEFAULT 'video', item_id TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (video_id) REFERENCES videos(id));
  CREATE TABLE IF NOT EXISTS notebooks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, color TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS notebook_items (id INTEGER PRIMARY KEY AUTOINCREMENT, notebook_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id TEXT NOT NULL, video_id INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE, FOREIGN KEY (video_id) REFERENCES videos(id));
  CREATE TABLE IF NOT EXISTS user_progress (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, video_id INTEGER NOT NULL, item_type TEXT DEFAULT 'video', item_id TEXT, last_sentence INTEGER DEFAULT 0, completed INTEGER DEFAULT 0, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (video_id) REFERENCES videos(id), UNIQUE(user_id, video_id));
  CREATE TABLE IF NOT EXISTS review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, video_id INTEGER, item_type TEXT, item_id TEXT, action TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS devices (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, device_id TEXT, device_name TEXT, last_seen DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, video_id INTEGER NOT NULL, subtitle_index INTEGER NOT NULL, content TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (video_id) REFERENCES videos(id), UNIQUE(user_id, video_id, subtitle_index));
  CREATE TABLE IF NOT EXISTS review_states (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, video_id INTEGER, item_type TEXT NOT NULL, item_id TEXT NOT NULL, familiarity_level INTEGER DEFAULT 0, next_review_at DATETIME, review_count INTEGER DEFAULT 0, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (video_id) REFERENCES videos(id), UNIQUE(user_id, item_type, item_id));
  CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT, content TEXT NOT NULL, contact TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS activation_links (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE NOT NULL, user_id INTEGER, phone TEXT, initial_password TEXT, used_at DATETIME, voided_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS password_reset_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_hash TEXT UNIQUE NOT NULL, expires_at DATETIME NOT NULL, used_at DATETIME, voided_at DATETIME, created_by INTEGER, used_ip TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id));
  CREATE INDEX IF NOT EXISTS idx_password_reset_codes_user ON password_reset_codes(user_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS dict_cache (cache_key TEXT PRIMARY KEY, term TEXT NOT NULL, video_id TEXT, subtitle_index INTEGER, payload TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'upstream', created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, phone TEXT, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT, user_agent TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_dict_cache_term ON dict_cache(term);
  CREATE INDEX IF NOT EXISTS idx_videos_episode ON videos(episode);
  CREATE INDEX IF NOT EXISTS idx_videos_category ON videos(category);
  CREATE INDEX IF NOT EXISTS idx_videos_original_id ON videos(original_id);
  CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);
  CREATE INDEX IF NOT EXISTS idx_favorites_user_created ON favorites(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notebooks_user ON notebooks(user_id);
  CREATE INDEX IF NOT EXISTS idx_notebook_items_notebook ON notebook_items(notebook_id);
  CREATE INDEX IF NOT EXISTS idx_notebook_items_nb_type_id ON notebook_items(notebook_id, item_type, item_id);
  CREATE INDEX IF NOT EXISTS idx_user_progress_user ON user_progress(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_progress_user_updated ON user_progress(user_id, updated_at);
  CREATE INDEX IF NOT EXISTS idx_notes_user_video ON notes(user_id, video_id);
  CREATE INDEX IF NOT EXISTS idx_review_states_user ON review_states(user_id);
  CREATE INDEX IF NOT EXISTS idx_review_states_user_item ON review_states(user_id, item_id, item_type);
  CREATE INDEX IF NOT EXISTS idx_review_logs_user_created ON review_logs(user_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_user_device ON devices(user_id, device_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_activation_links_token ON activation_links(token);
`;

const MIGRATIONS: [string, string, string][] = [
  ['users', 'nickname', 'TEXT'], ['users', 'email', 'TEXT'], ['users', 'avatar', 'TEXT'],
  ['users', 'is_active', 'INTEGER NOT NULL DEFAULT 1'], ['users', 'token_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'role', "TEXT NOT NULL DEFAULT 'user'"],
  ['users', 'last_active_at', 'DATETIME'], ['users', 'last_ip', 'TEXT'],
  ['user_progress', 'item_type', "TEXT DEFAULT 'video'"], ['user_progress', 'item_id', 'TEXT'],
  ['devices', 'device_id', 'TEXT'], ['notebooks', 'color', 'TEXT'], ['videos', 'original_title', 'TEXT'],
  ['videos', 'source_episode', 'INTEGER'],
  ['activation_links', 'used_ip', 'TEXT'],
  ['activation_links', 'used_device', 'TEXT'],
  ['activation_links', 'used_user_agent', 'TEXT'],
];

const SCHEMA_VERSION = 2;

export async function initDatabase(): Promise<DatabaseSync> {
  if (db) closeDatabase();
  fs.mkdirSync(path.dirname(config.database.path), { recursive: true });
  db = new DatabaseSync(config.database.path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA cache_size = -16000; PRAGMA temp_store = MEMORY; PRAGMA mmap_size = 67108864;');
  const uv = Number(queryOne('PRAGMA user_version')?.user_version || 0);
  if (uv < SCHEMA_VERSION) {
    db.exec(SCHEMA_SQL);
    const tableCols = new Map<string, Set<string>>();
    for (const [table, col, def] of MIGRATIONS) {
      let cols = tableCols.get(table);
      if (!cols) {
        cols = new Set(queryAll(`PRAGMA table_info(${table})`).map((c) => c.name));
        tableCols.set(table, cols);
      }
      if (!cols.has(col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
        cols.add(col);
      }
    }
    if (queryOne('SELECT 1 AS x FROM videos WHERE source_episode IS NULL LIMIT 1')) {
      db.exec('UPDATE videos SET source_episode = episode WHERE source_episode IS NULL');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_source_episode ON videos(source_episode)');
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  } else {
    queryOne('SELECT 1 FROM sqlite_master LIMIT 1');
  }
  notifyVideos();
  return db;
}

export function getDatabase(): DatabaseSync {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db;
}

export function saveDatabase() { if (db) try { db.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch {} }
export async function flushDatabase() { saveDatabase(); }
export function closeDatabase() {
  stmtCache.clear();
  if (db) { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {} db.close(); db = null; }
}

export function transaction<T>(cb: () => T): T {
  const d = getDatabase();
  if (txDepth > 0) return cb();
  d.exec('BEGIN IMMEDIATE');
  txDepth = 1;
  try {
    const res = cb();
    if (res && typeof (res as any).then === 'function') throw new Error('Database transaction callbacks must be synchronous');
    d.exec('COMMIT');
    txDepth = 0;
    return res;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch {}
    txDepth = 0;
    throw err;
  }
}

export const queryAll = (sql: string, params: any[] = []): any[] => getStmt(sql).all(...params) as any[];
export const queryOne = (sql: string, params: any[] = []): any | undefined => getStmt(sql).get(...params) as any | undefined;
export function run(sql: string, params: any[] = []): { changes: number; lastInsertRowid: number } {
  const info = getStmt(sql).run(...params);
  if (/\bvideos\b/i.test(sql)) notifyVideos();
  return { changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) };
}
