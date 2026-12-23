import { getDatabaseVideoId } from '../services/videoCache';
import { queryOne } from './connection';

export function resolveVideoDatabaseId(videoId: string | number): number | null {
  const cached = getDatabaseVideoId(videoId);
  if (cached !== null) return cached;
  const key = String(videoId);
  const byOrig = queryOne('SELECT id FROM videos WHERE original_id = ? LIMIT 1', [key]);
  if (byOrig) return Number(byOrig.id);
  if (/^\d+$/.test(key)) {
    const byId = queryOne('SELECT id FROM videos WHERE id = ? LIMIT 1', [Number(key)]);
    if (byId) return Number(byId.id);
  }
  return null;
}
