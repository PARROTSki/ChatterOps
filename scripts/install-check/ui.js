// For mac.sh: reads or presses what's on a Mac's screen (osascript -l JavaScript ui.js …), through System Events.
//   texts <process>…             every window's words and buttons
//   windows                      which programs have a window up
//   press <process> <button>…    presses the first of these buttons (or switches) that's there: answers "pressed <name>"
//                                or "none". "*words" matches a name that has the words in it.
//   switch <process> <words>     presses the switch in the same row as these words.
function safe(f) {
  try {
    const v = f();
    return v === null || v === undefined ? '' : String(v);
  } catch (e) {
    return '';
  }
}

const WORDS = /StaticText|Button|CheckBox|Switch|TextField|Link|Heading|Image/;

function windowsOf(name) {
  const p = Application('System Events').processes.byName(name);
  try {
    if (!p.exists()) return [];
    return p.windows();
  } catch (e) {
    return [];
  }
}

function inside(w) {
  try {
    return w.entireContents();
  } catch (e) {
    return [];
  }
}

function texts(names) {
  const out = [];
  for (const name of names) {
    windowsOf(name).forEach((w, i) => {
      out.push(`# ${name}, window ${i + 1}: ${safe(() => w.name())} ${safe(() => JSON.stringify([w.position(), w.size()]))}`);
      for (const el of inside(w).slice(0, 500)) {
        const role = safe(() => el.role());
        if (!WORDS.test(role)) continue;
        const words = [safe(() => el.name()), safe(() => el.value()), safe(() => el.description())].filter((s, n, all) => s && s !== 'missing value' && all.indexOf(s) === n);
        if (words.length) out.push(`  ${role.replace('AX', '')}: ${words.join(' | ')}`);
      }
    });
  }
  return out.join('\n') || '(no windows)';
}

function windows() {
  const out = [];
  for (const p of Application('System Events').processes()) {
    const n = Number(safe(() => p.windows.length));
    if (n) out.push(`${safe(() => p.name())} (${n})`);
  }
  return out.join(', ') || '(none)';
}

function press(process, wanted) {
  for (const w of windowsOf(process)) {
    const all = inside(w);
    for (const want of wanted) {
      for (const el of all) {
        if (!/Button|CheckBox|Switch/.test(safe(() => el.role()))) continue;
        const names = [safe(() => el.name()), safe(() => el.description()), safe(() => el.title())];
        if (!names.some((n) => (want.startsWith('*') ? n.includes(want.slice(1)) : n === want))) continue;
        try {
          el.actions.byName('AXPress').perform();
          return `pressed ${want}`;
        } catch (e) {
          try {
            el.click();
            return `pressed ${want}`;
          } catch (e2) {
            return `couldn't press ${want}: ${e2}`;
          }
        }
      }
    }
  }
  return 'none';
}

function middle(el) {
  try {
    return el.position()[1] + el.size()[1] / 2;
  } catch (e) {
    return NaN;
  }
}

function pressSwitch(process, words) {
  for (const w of windowsOf(process)) {
    const all = inside(w);
    const switches = all.filter((el) => /CheckBox|Switch/.test(safe(() => el.role())));
    for (const el of all) {
      if (safe(() => el.role()) !== 'AXStaticText' || ![safe(() => el.name()), safe(() => el.value())].includes(words)) continue;
      const near = switches.find((s) => Math.abs(middle(s) - middle(el)) < 14);
      if (!near) continue;
      try {
        near.actions.byName('AXPress').perform();
      } catch (e) {
        near.click();
      }
      return `pressed the switch next to ${words}`;
    }
    const named = switches.find((el) => [safe(() => el.name()), safe(() => el.description()), safe(() => el.title())].some((n) => n.includes(words)));
    if (named) {
      named.actions.byName('AXPress').perform();
      return `pressed the switch named ${words}`;
    }
  }
  return 'none';
}

function run(argv) {
  const [what, ...rest] = argv;
  if (what === 'texts') return texts(rest);
  if (what === 'windows') return windows();
  if (what === 'press') return press(rest[0], rest.slice(1));
  if (what === 'switch') return pressSwitch(rest[0], rest[1]);
  return 'texts, windows, press or switch?';
}
