// Looks through this repository, and the built program when there is one (dist/, and each packaged app.asar and
// updater file in release/), for names that must never appear in them. The names are kept as SHA-256 hashes of the
// lower-case word, so this file doesn't spell them out. Exit 1, saying the file and line, when one turns up.
// npm run check-names; CI runs it on every push and before every release.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const NAMES = new Set(['85ce28104979d2978c776682eb12c5a594d80c80bf2fa6435179e742ab41bd77']);

const hash = (word) => createHash('sha256').update(word).digest('hex');
const known = new Map();
function banned(word) {
  const w = word.toLowerCase();
  if (w.length < 3 || w.length > 40) return false;
  let hit = known.get(w);
  if (hit === undefined) {
    hit = NAMES.has(hash(w));
    known.set(w, hit);
  }
  return hit;
}

/** Each word of the text: runs of letters and digits, and their parts (AdamPC → Adam, PC; snake_case, kebab-case). */
function* words(text) {
  for (const run of text.matchAll(/[A-Za-z0-9]+/g)) {
    yield run[0];
    for (const part of run[0].matchAll(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+/g)) if (part[0] !== run[0]) yield part[0];
  }
}

/** The places in `file` where a banned name appears: [line, the line's start]. */
function findIn(file) {
  const text = fs.readFileSync(file).toString('latin1');
  const found = [];
  let line = 1;
  let at = 0;
  for (const run of text.matchAll(/[A-Za-z0-9]+|\n/g)) {
    if (run[0] === '\n') {
      line++;
      at = run.index + 1;
      continue;
    }
    for (const word of words(run[0])) {
      if (banned(word)) {
        found.push(`${line}: ${text.slice(at, Math.min(text.indexOf('\n', at) >>> 0, at + 120)).trim().slice(0, 120)}`);
        break;
      }
    }
  }
  return found;
}

function gitFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return out
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((f) => path.join(root, f))
    .filter((f) => fs.existsSync(f) && fs.statSync(f).isFile());
}

function walk(dir, keep, depth = 0, out = []) {
  if (!fs.existsSync(dir) || depth > 8) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Electron's own frameworks and locales: nothing of this project's in there.
      if (/^(Frameworks|locales|node_modules)$/.test(entry.name)) continue;
      walk(full, keep, depth + 1, out);
    } else if (keep(entry.name)) out.push(full);
  }
  return out;
}

const files = [
  ...gitFiles(),
  ...walk(path.join(root, 'dist'), () => true),
  ...walk(path.join(root, 'release'), (name) => name === 'app.asar' || name === 'app-update.yml' || /\.ya?ml$/.test(name) || name === 'Info.plist'),
];

let problems = 0;
for (const file of [...new Set(files)]) {
  for (const where of findIn(file)) {
    problems++;
    console.error(`${path.relative(root, file)}:${where}`);
  }
}
if (problems) {
  console.error(`\n${problems} place${problems === 1 ? '' : 's'} with a name that must never appear here (scripts/check-names.mjs).`);
  process.exit(1);
}
console.log(`No banned names in ${files.length} files.`);
