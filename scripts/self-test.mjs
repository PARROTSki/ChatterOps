// Runs the packaged program's self-test (src/main/selfTest.ts) and checks its answer. GitHub Actions runs it after
// electron-builder on Windows, macOS and Linux (.github/workflows/checks.yml and build.yml); `npm run self-test` after
// `npm run dist:dir` does the same here.
//
//   node scripts/self-test.mjs [--app <the program, or its folder>] [--out <file>] [--expect-update-config]
//
// Without --app it finds the copy electron-builder made in release/ for this computer. The answer is read from the file
// the program writes (--self-test-out=…: a Windows program has no console of its own, and xvfb-run mixes stderr into
// stdout); stdout is checked for the same line, and said when it differs. Exit 0 when the program answered ok (and,
// with --expect-update-config, knows that updates come from GitHub's PARROTSki/ChatterOps), 1 otherwise.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = 90_000;

function option(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : (process.argv[i + 1] ?? null);
}

/** The program's executable inside a folder electron-builder made (or the path itself when it's the executable). */
function executableIn(given) {
  const p = path.resolve(given);
  if (!fs.existsSync(p)) return null;
  const stat = fs.statSync(p);
  if (stat.isFile()) return p;
  if (p.endsWith('.app')) return path.join(p, 'Contents', 'MacOS', 'ChatterOps');
  for (const name of ['ChatterOps.exe', 'chatterops', 'ChatterOps']) {
    const file = path.join(p, name);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  const app = path.join(p, 'ChatterOps.app');
  if (fs.existsSync(app)) return path.join(app, 'Contents', 'MacOS', 'ChatterOps');
  return null;
}

/** electron-builder's unpacked copy for this computer in release/. */
function findPackaged() {
  const release = path.join(root, 'release');
  const folders = {
    win32: ['win-unpacked', 'win-x64-unpacked', 'win-arm64-unpacked'],
    // An Apple Silicon Mac runs either (Intel through Rosetta); its own first.
    darwin: process.arch === 'arm64' ? ['mac-arm64', 'mac-universal', 'mac', 'mac-x64'] : ['mac', 'mac-x64', 'mac-universal'],
    linux: ['linux-unpacked', 'linux-arm64-unpacked'],
  }[process.platform] ?? [];
  for (const folder of folders) {
    const exe = executableIn(path.join(release, folder));
    if (exe && fs.existsSync(exe)) return exe;
  }
  return null;
}

const given = option('--app');
const exe = given ? executableIn(given) : findPackaged();
if (!exe || !fs.existsSync(exe)) {
  console.error(given ? `No program found at ${given}.` : 'No packaged program in release/: run electron-builder --dir (npm run dist:dir) first.');
  process.exit(1);
}

const answerFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chatterops-self-test-run-')), 'answer.json');
const args = ['--self-test', `--self-test-out=${answerFile}`];
// Chromium's sandbox can't run as root (a container).
if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox');
let command = exe;
// Linux without a display: a virtual one (xvfb-run, which mixes stderr into stdout: the answer file is what counts).
if (process.platform === 'linux' && !process.env.DISPLAY) {
  args.unshift('-a', '-s', '-screen 0 1600x1000x24', exe);
  command = 'xvfb-run';
}

console.log(`Self-test of ${exe}`);
const started = Date.now();
const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
const timer = setTimeout(() => {
  console.error(`No answer within ${TIMEOUT_MS / 1000} seconds: stopping it.`);
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else child.kill('SIGKILL');
}, TIMEOUT_MS);
const code = await new Promise((resolve) => {
  child.on('error', (err) => {
    console.error(`It couldn’t be started: ${err.message}`);
    resolve(-1);
  });
  child.on('exit', (exitCode, signal) => resolve(exitCode ?? (signal ? `signal ${signal}` : -1)));
});
clearTimeout(timer);
const seconds = ((Date.now() - started) / 1000).toFixed(1);

const problems = [];
let report = null;
let text = '';
try {
  text = fs.readFileSync(answerFile, 'utf8').trim();
  report = JSON.parse(text);
} catch {
  problems.push(`The program wrote no answer to ${answerFile} (it ended with ${code} after ${seconds} s).`);
}

// Tidy up: this run's answer folder, and the program's temporary profile (Chromium writes a few files into it while the
// program ends, after the program removed it).
fs.rmSync(path.dirname(answerFile), { recursive: true, force: true });
const profile = report?.userData?.path;
if (typeof profile === 'string' && path.dirname(profile) === path.resolve(os.tmpdir()) && /^chatterops-self-test-[A-Za-z0-9]{6}$/.test(path.basename(profile))) {
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // Windows may hold a file a moment longer: the next self-test removes it.
  }
}

// The same line on stdout (where it was captured on its own).
const line = stdout.split(/\r?\n/).find((l) => l.startsWith('{"selfTest"'));
const notes = [];
if (report && !line) notes.push('stdout didn’t carry the answer (the answer file did).');
else if (report && line.trim() !== text) notes.push('stdout’s answer differs from the answer file.');

if (report) {
  if (report.selfTest !== 'ChatterOps') problems.push('The answer isn’t a ChatterOps self-test.');
  if (report.ok !== true) problems.push(...(report.failures?.length ? report.failures : ['The program said it isn’t ok.']));
  if ((report.ok === true) !== (code === 0)) problems.push(`The program ended with ${code} but answered ok: ${report.ok}.`);
  if (process.argv.includes('--expect-update-config')) {
    const c = report.updates?.config;
    if (!c?.found) problems.push('The program has no app-update.yml: Windows couldn’t update it.');
    else if (c.provider !== 'github' || c.owner !== 'PARROTSki' || c.repo !== 'ChatterOps') {
      problems.push(`app-update.yml points elsewhere: ${c.provider} ${c.owner}/${c.repo}.`);
    }
  }
}

if (report) console.log(JSON.stringify(report, null, 2));
const out = option('--out');
if (out) fs.writeFileSync(out, `${JSON.stringify(report ?? { selfTest: 'ChatterOps', ok: false, failures: problems, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) }, null, 2)}\n`);
for (const note of [...notes, ...(report?.notes ?? [])]) console.log(`Note: ${note}`);

// On GitHub Actions: a few lines on the run's page (its summary).
if (process.env.GITHUB_STEP_SUMMARY) {
  const r = report ?? {};
  const fg = r.foreground?.answer;
  const lines = [
    `### Self-test on ${r.platform ?? process.platform} ${r.arch ?? process.arch}: ${problems.length ? 'failed' : 'ok'} (${seconds} s)`,
    '',
    `- ChatterOps ${r.version ?? '?'} on Electron ${r.electron ?? '?'}${r.packaged ? ', packaged' : ''}`,
    `- The page: ${r.page?.rendered ? 'the sign-in screen showed' : 'didn’t show'}${r.page?.bridge ? ', window.chatterops there' : ''}`,
    `- The app in front: ${r.foreground?.answered ? (fg ? `${fg.app ?? '?'} (${fg.exe ?? '?'})${fg.title ? `, “${fg.title}”` : ', no title'}` : 'nothing') : 'not read'}`,
    `- Displays: ${r.displays?.count ?? '?'}; a screenshot: ${r.capture?.ok ? `${r.capture.width} × ${r.capture.height}` : (r.capture?.skipped ?? r.capture?.error ?? 'none')}`,
    `- Updates: ${r.updates?.support ?? '?'}; the updater ${r.updates?.updaterLoads ? 'loads' : 'doesn’t load'}; app-update.yml ${r.updates?.config?.found ? `${r.updates.config.provider} ${r.updates.config.owner}/${r.updates.config.repo}` : 'none'}`,
    ...problems.map((p) => `- **Problem:** ${p}`),
    ...[...notes, ...(r.notes ?? [])].map((n) => `- Note: ${n}`),
    '',
  ];
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  } catch {
    // The summary is a nicety.
  }
}
if (problems.length) {
  console.error(`\nSelf-test FAILED (${seconds} s):`);
  for (const p of problems) console.error(`  - ${p}`);
  if (!report) console.error(`\n--- its output (end) ---\n${(stdout + stderr).split('\n').slice(-40).join('\n')}`);
  process.exit(1);
}
console.log(`\nSelf-test ok (${seconds} s).`);
