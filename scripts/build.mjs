// Builds the program into dist/: the window's page with Vite (dist/renderer), the main process and the preload script
// with esbuild (dist/main/index.js, dist/preload/index.js), and copies assets/ (icons) to dist/assets.
//
// The server's address is built into the main process scrambled (src/main/server.ts): SERVER below, as
// scripts/scramble.mjs writes it. CHATTEROPS_SERVER, when set, builds another address in instead (a server on this
// computer, for testing a build); CHATTEROPS_SERVER=none builds one with no server at all.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import { scramble } from './scramble.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
// --node-only: only the main process and the preload script (the page stays as it was built).
const nodeOnly = process.argv.includes('--node-only');

/** The server's address, scrambled (scripts/scramble.mjs). */
export const SERVER = 'TMxBtJBBhMBCVABAGRDBHAWXfdABVwxK';

/** CHATTEROPS_SERVER checked and tidied: https (http only on this computer), no trailing slash, nothing after the path. */
export function serverFromEnv(value = process.env.CHATTEROPS_SERVER) {
  const text = (value ?? '').trim();
  if (!text || text === 'none') return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('CHATTEROPS_SERVER isn’t a web address.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('CHATTEROPS_SERVER must start with https://.');
  if (url.username || url.password || url.search || url.hash) throw new Error('CHATTEROPS_SERVER must be only the address.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export async function buildNode() {
  const server = serverFromEnv();
  const builtIn = server ? scramble(server) : process.env.CHATTEROPS_SERVER?.trim() === 'none' ? '' : SERVER;
  const common = {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    sourcemap: 'linked',
    logLevel: 'warning',
    define: {
      'process.env.CHATTEROPS_BUILD_VERSION': JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version),
      __CHATTEROPS_SERVER__: JSON.stringify(builtIn),
    },
  };
  await esbuild({ ...common, entryPoints: [path.join(root, 'src/main/index.ts')], outfile: path.join(dist, 'main/index.js') });
  await esbuild({ ...common, entryPoints: [path.join(root, 'src/preload/index.ts')], outfile: path.join(dist, 'preload/index.js') });
  const assets = path.join(root, 'assets');
  if (fs.existsSync(assets)) fs.cpSync(assets, path.join(dist, 'assets'), { recursive: true });
}

async function main() {
  if (!nodeOnly) {
    fs.rmSync(dist, { recursive: true, force: true });
    await vite({ configFile: path.join(root, 'vite.config.mts'), logLevel: 'warn' });
  }
  await buildNode();
  const which = serverFromEnv() ? 'the server from CHATTEROPS_SERVER' : process.env.CHATTEROPS_SERVER?.trim() === 'none' ? 'no server' : 'its own server';
  console.log(`Built into dist/ (with ${which}).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
