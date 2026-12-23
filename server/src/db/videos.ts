import { getDatabaseVideoId } from '../services/videoCache';
import { queryOne } from './connection';

export function resolveVideoDatabaseId(videoId: string | number): number | null {
  const cached = getDatabaseVideoId(videoId);
  if (cached !== null) return cached;
  const video = queryOne('SELECT id FROM videos WHERE original_id = ? OR id = ? LIMIT 1', [String(videoId), videoId]);
  return video ? Number(video.id) : null;
}
