import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'production';
process.env.STUDIO_DATA_DIR ??= join(process.platform === 'win32' ? tmpdir() : '/tmp', 'agentic-studio-data');
if (process.env.STUDIO_SETTINGS_PASSWORD?.trim()) process.env.STUDIO_BIND ??= '0.0.0.0';

// Server modules read these settings during initialization.
await import('../server.mjs');
