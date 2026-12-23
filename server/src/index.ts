// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).
import { startApp } from './app';
import { config, validateConfig } from './config';
import { closeDatabase } from './db/connection';

async function main() {
  validateConfig();
  const app = await startApp();
  const server = app.listen(config.port, config.host, () => console.log(`EchoClip Server listening on http://${config.host}:${config.port}`));
  let closing = false;
  const shutdown = (sig: string) => {
    if (closing) return;
    closing = true;
    console.log(`Received ${sig}; shutting down...`);
    server.close((err) => {
      let code = err ? 1 : 0;
      try { closeDatabase(); } catch (e) { console.error('Failed to close database during shutdown:', e); code = 1; }
      process.exit(code);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
