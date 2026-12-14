// Checks what Windows' updater needs from a release before it's made (GitHub Actions, build.yml, after `npm run
// dist:win`): release/latest.yml for this version, naming the installer next to it with its size and SHA-512, and the
// installer's .blockmap (so only what changed is downloaded). Without them a release would never reach the Windows
// computers by itself.
//
//   node scripts/check-update-files.mjs [--dir release]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--dir');
const dir = path.resolve(root, i === -1 ? 'release' : (process.argv[i + 1] ?? 'release'));
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

/** The top-level `key: value` lines and the files' `- url:` entries of electron-builder's latest.yml (no YAML parser needed). */
function readLatest(text) {
  const top = {};
  const urls = [];
  for (const raw of text.split(/\r?\n/)) {
    const top1 = /^([A-Za-z0-9]+):\s*(.*)$/.exec(raw);
    if (top1) top[top1[1]] = top1[2].replace(/^['"]|['"]$/g, '');
    const url = /^\s*-\s*url:\s*(.+)$/.exec(raw);
    if (url) urls.push(url[1].trim().replace(/^['"]|['"]$/g, ''));
  }
  return { top, urls };
}

const problems = [];
const latestFile = path.join(dir, 'latest.yml');
if (!fs.existsSync(latestFile)) {
  problems.push(`There’s no latest.yml in ${dir}: is electron-builder.yml’s publish section still there?`);
} else {
  const { top, urls } = readLatest(fs.readFileSync(latestFile, 'utf8'));
  if (top.version !== version) problems.push(`latest.yml says version ${top.version ?? 'none'}, package.json ${version}.`);
  const installer = top.path ?? urls[0];
  if (!installer) problems.push('latest.yml names no installer.');
  else {
    const file = path.join(dir, installer);
    if (!fs.existsSync(file)) problems.push(`latest.yml names ${installer}, which isn’t in ${dir}.`);
    else {
      const sha512 = createHash('sha512').update(fs.readFileSync(file)).digest('base64');
      if (top.sha512 !== sha512) problems.push(`latest.yml’s SHA-512 for ${installer} isn’t the installer’s.`);
      if (!fs.existsSync(`${file}.blockmap`)) problems.push(`There’s no ${installer}.blockmap (the updater downloads only what changed with it).`);
      if (/\s/.test(installer)) problems.push(`The installer’s name has a space (${installer}): GitHub would rename it and the updater wouldn’t find it.`);
      if (!problems.length) console.log(`Windows’ updater files are there: latest.yml (version ${version}), ${installer} and its .blockmap.`);
    }
  }
}

if (problems.length) {
  console.error('The release wouldn’t update the Windows computers:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
