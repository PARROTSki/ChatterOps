// The foreground helpers' answers, as each OS's helper writes them: read into the app, title, window id and bounds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  boundsOf,
  cleanText,
  fromHelperObject,
  parseFake,
  parseMacOutput,
  parseWindowsLine,
  parseXdotool,
  splitXdotool,
} from '../../src/main/monitor/foregroundParse';
import { MAC_SCRIPT, WINDOWS_SCRIPT } from '../../src/main/monitor/helperScripts';
import { FakeReader, MacReader, WindowsReader, windowsPowerShell, writeScript } from '../../src/main/monitor/foreground';

describe('cleanText', () => {
  it('keeps non-ASCII text and tidies spaces', () => {
    assert.equal(cleanText('  Mía — Chats  ', 80), 'Mía — Chats');
    assert.equal(cleanText('私のチャット\t| Fanvue', 80), '私のチャット | Fanvue');
    assert.equal(cleanText('Ana 💬 (3)', 80), 'Ana 💬 (3)');
  });
  it('drops control characters and broken surrogate halves', () => {
    assert.equal(cleanText('a\u0000b\u0007c\u2028d', 80), 'a b c d');
    assert.equal(cleanText('chat \uD83D', 80), 'chat');
    assert.equal(cleanText('\uDC00chat', 80), 'chat');
  });
  it('cuts to the limit without splitting an emoji', () => {
    const text = `${'x'.repeat(79)}💬`;
    assert.equal(cleanText(text, 80), 'x'.repeat(79));
    assert.equal(cleanText('y'.repeat(500), 300)?.length, 300);
  });
  it('gives null for nothing', () => {
    assert.equal(cleanText('   ', 80), null);
    assert.equal(cleanText(undefined, 80), null);
    assert.equal(cleanText(42, 80), null);
  });
});

describe('boundsOf', () => {
  it('reads numbers and numeric text', () => {
    assert.deepEqual(boundsOf(10, '20', 300.4, 200), { x: 10, y: 20, width: 300, height: 200 });
    assert.deepEqual(boundsOf(-1920, 0, 1920, 1080), { x: -1920, y: 0, width: 1920, height: 1080 });
  });
  it('refuses empty, missing and minimized windows', () => {
    assert.equal(boundsOf(0, 0, 0, 10), null);
    assert.equal(boundsOf(0, 0, null, 10), null);
    assert.equal(boundsOf(-32000, -32000, 160, 28), null);
    assert.equal(boundsOf('a', 0, 1, 1), null);
  });
});

describe('Windows helper lines', () => {
  it('reads the ready and fatal lines', () => {
    assert.deepEqual(parseWindowsLine('{"ready":true}'), { kind: 'ready' });
    assert.deepEqual(parseWindowsLine('\uFEFF{"ready":true}\r'), { kind: 'ready' });
    assert.deepEqual(parseWindowsLine('{"fatal":"Add-Type failed"}'), { kind: 'fatal', error: 'Add-Type failed' });
  });
  it('reads an answer with escaped non-ASCII text (what the C# writes)', () => {
    const line =
      '{"id":7,"fg":{"app":"Google Chrome","exe":"chrome","title":"(3) Mensajes | Fanvue \\u2014 Ma\\u00eda \\ud83d\\udcac - Google Chrome","id":"263170","x":-8,"y":-8,"w":1936,"h":1056}}';
    const parsed = parseWindowsLine(line);
    assert.ok(parsed && parsed.kind === 'answer');
    assert.equal(parsed.id, 7);
    assert.deepEqual(parsed.fg, {
      app: 'Google Chrome',
      exe: 'chrome',
      title: '(3) Mensajes | Fanvue — Maía 💬 - Google Chrome',
      id: '263170',
      bounds: { x: -8, y: -8, width: 1936, height: 1056 },
    });
  });
  it('reads a window without bounds or title, and nothing in front', () => {
    const parsed = parseWindowsLine('{"id":3,"fg":{"app":null,"exe":"Infloww","title":"","id":"1234"}}');
    assert.ok(parsed && parsed.kind === 'answer');
    assert.deepEqual(parsed.fg, { app: 'Infloww', exe: 'Infloww', title: null, id: '1234', bounds: null });
    assert.deepEqual(parseWindowsLine('{"id":4,"fg":null}'), { kind: 'answer', id: 4, fg: null });
  });
  it('ignores garbage', () => {
    for (const line of ['', 'WARNING: something', '{"id":', '[1,2]', 'null', '{"id":1}', '{}']) assert.equal(parseWindowsLine(line), null, line);
  });
});

describe('macOS helper output', () => {
  it('reads the JSON line', () => {
    const out = '{"app":"Google Chrome","exe":"com.google.Chrome","title":"Messages | Fanvue","id":"4021","x":0,"y":25,"w":1440,"h":875}\n';
    assert.deepEqual(parseMacOutput(out), {
      app: 'Google Chrome',
      exe: 'com.google.Chrome',
      title: 'Messages | Fanvue',
      id: '4021',
      bounds: { x: 0, y: 25, width: 1440, height: 875 },
    });
  });
  it('keeps the app when the window part is missing (no Screen Recording)', () => {
    const out = '{"app":"Infloww","exe":"com.infloww.app","title":null,"id":null,"x":null,"y":null,"w":null,"h":null}';
    assert.deepEqual(parseMacOutput(out), { app: 'Infloww', exe: 'com.infloww.app', title: null, id: null, bounds: null });
  });
  it('reads escaped non-ASCII and skips other lines', () => {
    const out = 'osascript: some warning\n{"app":"Safari","exe":"com.apple.Safari","title":"Caf\\u00e9 \\u2013 CreatorHero","id":"88","x":10,"y":10,"w":800,"h":600}\n';
    assert.equal(parseMacOutput(out)?.title, 'Café – CreatorHero');
  });
  it('gives null for garbage', () => {
    assert.equal(parseMacOutput(''), null);
    assert.equal(parseMacOutput('execution error: Error: ReferenceError (-2700)'), null);
    assert.equal(parseMacOutput('{"app":null,"title":null,"id":null}'), null);
  });
});

describe('the macOS script', () => {
  // The real script, run against stand-ins for JXA's ObjC bridge: it picks the front app's first normal window.
  function runScript(apps: { name: string; bundle: string; pid: number }, windows: Record<string, unknown>[] | Error) {
    const wrap = (v: unknown) => ({ value: v });
    const context = {
      ObjC: {
        import: () => undefined,
        unwrap: (v: { value: unknown } | undefined) => v?.value,
        castRefToObject: (v: unknown) => v,
        deepUnwrap: (v: unknown) => v,
      },
      $: {
        NSWorkspace: {
          sharedWorkspace: {
            frontmostApplication: { localizedName: wrap(apps.name), bundleIdentifier: wrap(apps.bundle), processIdentifier: apps.pid },
          },
        },
        CGWindowListCopyWindowInfo: (options: number, id: number) => {
          assert.equal(options, 17);
          assert.equal(id, 0);
          if (windows instanceof Error) throw windows;
          return windows;
        },
      },
    };
    vm.createContext(context);
    vm.runInContext(`${MAC_SCRIPT}\n;this.__out = run();`, context);
    return (context as unknown as { __out: string }).__out;
  }

  it('answers the front window of the front app', () => {
    const out = runScript({ name: 'Google Chrome', bundle: 'com.google.Chrome', pid: 501 }, [
      { kCGWindowOwnerPID: 77, kCGWindowLayer: 0, kCGWindowName: 'Other app', kCGWindowNumber: 1 },
      { kCGWindowOwnerPID: 501, kCGWindowLayer: 25, kCGWindowName: 'menu', kCGWindowNumber: 2 },
      { kCGWindowOwnerPID: 501, kCGWindowLayer: 0, kCGWindowName: 'Chats · Infloww 💬', kCGWindowNumber: 3, kCGWindowBounds: { X: 0, Y: 25, Width: 1440, Height: 875 } },
      { kCGWindowOwnerPID: 501, kCGWindowLayer: 0, kCGWindowName: 'Behind', kCGWindowNumber: 4 },
    ]);
    assert.match(out, /^[\x20-\x7e]+$/, 'the output is plain ASCII');
    assert.deepEqual(parseMacOutput(out), {
      app: 'Google Chrome',
      exe: 'com.google.Chrome',
      title: 'Chats · Infloww 💬',
      id: '3',
      bounds: { x: 0, y: 25, width: 1440, height: 875 },
    });
  });

  it('still answers the app when the window list fails', () => {
    const out = runScript({ name: 'Telegram', bundle: 'ru.keepcoder.Telegram', pid: 9 }, new Error('no access'));
    assert.deepEqual(parseMacOutput(out), { app: 'Telegram', exe: 'ru.keepcoder.Telegram', title: null, id: null, bounds: null });
  });
});

describe('xdotool output', () => {
  const out = 'Messages | Fanvue - Chromium\n4242\nWINDOW=2097157\nX=0\nY=0\nWIDTH=1280\nHEIGHT=1024\nSCREEN=0\n';
  it('splits the title, process id and geometry', () => {
    assert.deepEqual(splitXdotool(out), {
      title: 'Messages | Fanvue - Chromium',
      pid: 4242,
      vars: { WINDOW: '2097157', X: '0', Y: '0', WIDTH: '1280', HEIGHT: '1024', SCREEN: '0' },
    });
  });
  it('reads it as the app in front', () => {
    assert.deepEqual(parseXdotool(out, 'chromium'), {
      app: 'chromium',
      exe: 'chromium',
      title: 'Messages | Fanvue - Chromium',
      id: '2097157',
      bounds: { x: 0, y: 0, width: 1280, height: 1024 },
    });
  });
  it('copes with a missing process id and an empty title', () => {
    assert.deepEqual(splitXdotool('\n'), { title: null, pid: null, vars: {} });
    assert.equal(parseXdotool('Untitled\n', null)?.title, 'Untitled');
    assert.equal(parseXdotool('', null), null);
  });
});

describe('fake foreground', () => {
  it('reads App|Title and optional bounds; a title may hold "|"', () => {
    assert.deepEqual(parseFake('Fanvue|Messages | Fanvue'), { app: 'Fanvue', exe: 'Fanvue', title: 'Messages | Fanvue', id: 'fake', bounds: null });
    assert.deepEqual(parseFake('Chrome|Chats|10,20,800,600'), {
      app: 'Chrome',
      exe: 'Chrome',
      title: 'Chats',
      id: 'fake',
      bounds: { x: 10, y: 20, width: 800, height: 600 },
    });
    assert.deepEqual(parseFake('Google Chrome|Messages | Fanvue - Google Chrome|0, 0, 1280, 720')?.title, 'Messages | Fanvue - Google Chrome');
    assert.equal(parseFake('Infloww')?.title, null);
    assert.equal(parseFake('Infloww|Chats|10,20')?.title, 'Chats|10,20');
    assert.equal(parseFake(''), null);
  });
  it('reads it from a file at each sample ("@<file>"), null when the file is missing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-fake-'));
    const file = path.join(dir, 'fg.txt');
    const reader = new FakeReader(`@${file}`);
    assert.equal(await reader.read(), null);
    fs.writeFileSync(file, 'Infloww|Chats · Infloww\n');
    assert.equal((await reader.read())?.title, 'Chats · Infloww');
    fs.writeFileSync(file, 'YouTube|Funny cats - YouTube|0,0,800,600');
    assert.deepEqual(await reader.read(), { app: 'YouTube', exe: 'YouTube', title: 'Funny cats - YouTube', id: 'fake', bounds: { x: 0, y: 0, width: 800, height: 600 } });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('fromHelperObject', () => {
  it('falls back to the program name for the app', () => {
    assert.equal(fromHelperObject({ app: '', exe: 'WhatsApp.exe', title: 'Chats' })?.app, 'WhatsApp');
  });
  it('refuses non-objects', () => {
    assert.equal(fromHelperObject(null), null);
    assert.equal(fromHelperObject([1]), null);
    assert.equal(fromHelperObject('x'), null);
  });
});

describe('the helper scripts', () => {
  it('are plain ASCII (Windows PowerShell 5.1 reads a file without a BOM in the system code page)', () => {
    assert.match(WINDOWS_SCRIPT, /^[\x09\x0a\x0d\x20-\x7e]+$/);
    assert.match(MAC_SCRIPT, /^[\x09\x0a\x0d\x20-\x7e]+$/);
  });
  it('never uses $pid (PowerShell’s own read-only variable)', () => {
    assert.doesNotMatch(WINDOWS_SCRIPT, /\$pid\b/i);
  });
  it('closes the C# here-string at the start of a line', () => {
    assert.match(WINDOWS_SCRIPT, /\n'@\n/);
    assert.equal(WINDOWS_SCRIPT.split("@'").length, 2);
  });
  it('the macOS script is valid JavaScript', () => {
    assert.doesNotThrow(() => new vm.Script(MAC_SCRIPT));
  });
  it('writes the Windows script with CRLF line ends, once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-helpers-'));
    const file = writeScript(dir, 'foreground.ps1', WINDOWS_SCRIPT, true);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes('\r\n') && !/[^\r]\n/.test(text));
    const before = fs.statSync(file).mtimeMs;
    writeScript(dir, 'foreground.ps1', WINDOWS_SCRIPT, true);
    assert.equal(fs.statSync(file).mtimeMs, before);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// The real Windows script over its pipe. On Windows it's Windows PowerShell 5.1 (what chatters' computers run) asking
// the real desktop. Elsewhere PowerShell 7, when it's installed: the Windows calls fail (answered as null), which still
// exercises the whole protocol: starting, the ready line, one answer per request, restarting when it stops.
const onWindows = process.platform === 'win32';
const pwsh = onWindows
  ? windowsPowerShell()
  : ['/opt/pwsh/pwsh', 'pwsh'].find((p) => spawnSync(p, ['-NoProfile', '-Command', 'exit 0']).status === 0);

/** On Windows something may be in front (an answer with the app or the title), or nothing (null). */
function checkAnswer(fg: unknown): void {
  if (!onWindows) return assert.equal(fg, null, 'nothing in front off Windows');
  if (fg === null) return;
  const { app, title, bounds } = fg as { app: string | null; title: string | null; bounds: unknown };
  assert.ok(app !== null || title !== null, JSON.stringify(fg));
  assert.ok(bounds === null || typeof bounds === 'object');
}

describe('the Windows helper over its pipe', { skip: !pwsh && 'PowerShell isn’t installed here' }, () => {
  it('starts, answers each read, and starts again after being stopped', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-helpers-'));
    const scriptPath = writeScript(dir, 'foreground.ps1', WINDOWS_SCRIPT, true);
    const logs: string[] = [];
    const reader = new WindowsReader({ scriptPath, powershell: pwsh!, timeoutMs: 20_000, log: (m) => logs.push(m) });
    try {
      checkAnswer(await reader.read());
      checkAnswer(await reader.read());
      assert.equal(reader.status(), 'ok', logs.join('\n'));
      // Each read was answered (maybe with "nothing in front"): what the self-test tells apart from no answer.
      assert.equal(reader.stats().answers, 2, JSON.stringify(reader.stats()));
      assert.equal(reader.stats().problem, null);
      // Kill it behind its back: the next read starts it again.
      (reader as unknown as { proc: { kill(): void } }).proc.kill();
      await new Promise((r) => setTimeout(r, 300));
      checkAnswer(await reader.read());
      assert.ok(logs.some((l) => l.includes('stopped')), logs.join('\n'));
    } finally {
      reader.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('times out a read that gets no answer', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-helpers-'));
    // A "helper" that says it's ready and then never answers.
    const scriptPath = writeScript(dir, 'silent.ps1', "[Console]::Out.WriteLine('{\"ready\":true}')\nStart-Sleep -Seconds 60\n");
    const reader = new WindowsReader({ scriptPath, powershell: pwsh!, timeoutMs: 1_500, readyTimeoutMs: 20_000 });
    try {
      const first = reader.read();
      // The first read may land before it's ready; give it time, then a read must time out (not hang).
      await first;
      const started = Date.now();
      assert.equal(await reader.read(), null);
      assert.ok(Date.now() - started < 5_000);
      assert.equal(reader.stats().answers, 0);
      assert.equal(reader.stats().problem, 'no answer in time');
    } finally {
      reader.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// The real macOS helper (GitHub's Mac machines run the tests): osascript answers the app in front. Without Screen
// Recording the window's title is missing, but the app is always there.
describe('the macOS helper for real', { skip: process.platform !== 'darwin' && 'only on a Mac' }, () => {
  it('answers the app in front', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-helpers-'));
    const reader = new MacReader({ scriptPath: writeScript(dir, 'foreground.js', MAC_SCRIPT), timeoutMs: 20_000 });
    const fg = await reader.read();
    // A Mac with nobody logged in to its screen may have nothing in front; anything answered must be well formed.
    if (fg) assert.ok(fg.app || fg.exe, JSON.stringify(fg));
    assert.equal(reader.status(), 'ok');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
