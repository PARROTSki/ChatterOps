// Development: the page from Vite's dev server (hot reload), the main process built once, then Electron started on it.
// Pass CHATTEROPS_SERVER=http://localhost:5190 to use a server on this computer.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { buildNode } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: path.join(root, 'vite.config.mts') });
await server.listen();
const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/';
await buildNode();
const electron = (await import('electron')).default;
// Chromium's sandbox can't run as root (a container): only then is it switched off.
const args = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox', '.'] : ['.'];
const child = spawn(electron, args, { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on('exit', (code) => {
  void server.close();
  process.exit(code ?? 0);
});
