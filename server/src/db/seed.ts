import fs from 'fs';
import path from 'path';
import { initDatabase, run, queryAll, queryOne, transaction, closeDatabase } from './connection';
import { config } from '../config';

async function seed() {
  console.log('Initializing database...');
  await initDatabase();
  const contentRoot = config.content.path;
  const catalogPath = path.join(contentRoot, 'catalog.json');
  if (!fs.existsSync(catalogPath)) { console.error('catalog.json not found at:', catalogPath); process.exit(1); }
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
  const overridesPath = path.resolve(__dirname, '..', '..', '..', 'scripts', 'title-overrides.json');
  let titleOverrides: Record<string, string> = {};
  let authorOverrides: Record<string, string> = {};
  if (fs.existsSync(overridesPath)) {
    const ov = JSON.parse(fs.readFileSync(overridesPath, 'utf-8'));
    titleOverrides = ov.titles || {};
    authorOverrides = ov.author_overrides || {};
  }
  console.log(`Found ${catalog.course_count} courses to import (${Object.keys(titleOverrides).length} title overrides)`);
  const sortedCourses = [...catalog.courses].sort((a: any, b: any) => Number(a.episode) - Number(b.episode));
  let renumbered = 0;
  transaction(() => {
    const existingRows = queryAll('SELECT id, episode, source_episode, original_id FROM videos') as {
      id: number; episode: number; source_episode: number | null; original_id: string | null;
    }[];
    const bySourceEp = new Map<number, { id: number; episode: number }>();
    const byOrigId = new Map<string, { id: number; episode: number }>();
    for (const r of existingRows) {
      const sep = r.source_episode ?? r.episode;
      bySourceEp.set(sep, { id: r.id, episode: r.episode });
      if (r.original_id) byOrigId.set(String(r.original_id), { id: r.id, episode: r.episode });
    }

    const plan = sortedCourses.map((c: any, idx: number) => {
      const sourceEp = Number(c.episode);
      const displayEp = idx + 1;
      const existing = bySourceEp.get(sourceEp) ?? (c.id ? byOrigId.get(String(c.id)) : undefined);
      return { c, sourceEp, displayEp, existing };
    });

    for (const item of plan) {
      if (item.existing && item.existing.episode !== item.displayEp) {
        run('UPDATE videos SET episode = ? WHERE id = ?', [-item.existing.id, item.existing.id]);
        renumbered++;
      }
    }

    for (const { c, sourceEp, displayEp, existing } of plan) {
      const f = path.join(contentRoot, c.content_path.replace(/\\/g, '/'));
      let transcript = '[]', vocab = '[]';
      if (fs.existsSync(f)) {
        const d = JSON.parse(fs.readFileSync(f, 'utf-8'));
        transcript = JSON.stringify(d.transcript || []);
        vocab = JSON.stringify(d.vocab || []);
      } else console.warn(`  Content file not found: ${f}`);
      const resolvedTitle = titleOverrides[String(sourceEp)] || c.title;
      const cleanAuthor = String(c.author || '').replace(/^\ufeff/, '').trim();
      const resolvedAuthor = cleanAuthor ? (authorOverrides[cleanAuthor] || cleanAuthor) : null;
      const vals = [displayEp, sourceEp, c.id, resolvedTitle, c.title, resolvedAuthor, c.duration || null, c.category || null, c.level || null, c.accent || null, c.gender || null, c.cover || null, c.video_url || null, c.audio_url || null, c.youtube_url || null, c.has_deep_reading ? 1 : 0, transcript, vocab];
      if (existing) {
        run('UPDATE videos SET episode=?,source_episode=?,original_id=?,title=?,original_title=?,author=?,duration=?,category=?,level=?,accent=?,gender=?,cover_url=?,video_url=?,audio_url=?,youtube_url=?,has_deep_reading=?,transcript=?,vocab=? WHERE id=?', [...vals, existing.id]);
      } else {
        run('INSERT INTO videos (episode,source_episode,original_id,title,original_title,author,duration,category,level,accent,gender,cover_url,video_url,audio_url,youtube_url,has_deep_reading,transcript,vocab) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', vals);
      }
    }
  });
  if (renumbered > 0) console.log(`Renumbered ${renumbered} course(s) to continuous 1..${sortedCourses.length}`);
  console.log(`Done! Imported ${queryOne('SELECT COUNT(*) as count FROM videos')?.count || 0} courses into database`);
  closeDatabase();
}

seed().catch((err) => { console.error(err); process.exitCode = 1; });
