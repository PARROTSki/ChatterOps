/*
  A small log in the app data folder (logs/main.log, about 2 MB kept, the one before as main.old.log), so a problem on a
  chatter's computer can be looked into later. Never log tokens or passwords.
*/
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;

let file: string | null = null;
let size = 0;
const early: string[] = [];
/** Where log lines are echoed besides the file: the console as usual, only stderr (the self-test keeps stdout for its answer), or nowhere. */
let echo: 'console' | 'stderr' | 'off' = 'console';

export function setLogEcho(where: 'console' | 'stderr' | 'off'): void {
  echo = where;
}

export function setLogFolder(folder: string): void {
  try {
    fs.mkdirSync(folder, { recursive: true });
    file = path.join(folder, 'main.log');
    size = fs.existsSync(file) ? fs.statSync(file).size : 0;
    for (const line of early.splice(0)) append(line);
  } catch {
    file = null;
  }
}

function append(line: string): void {
  if (!file) {
    if (early.length < 200) early.push(line);
    return;
  }
  try {
    if (size + line.length > MAX_BYTES) {
      fs.renameSync(file, path.join(path.dirname(file), 'main.old.log'));
      size = 0;
    }
    fs.appendFileSync(file, line);
    size += Buffer.byteLength(line);
  } catch {
    // A log that can't be written never stops the program.
  }
}

function describe(part: unknown): string {
  if (part instanceof Error) return part.stack || `${part.name}: ${part.message}`;
  if (typeof part === 'string') return part;
  try {
    return JSON.stringify(part);
  } catch {
    return String(part);
  }
}

function write(level: 'info' | 'warn' | 'error', parts: unknown[]): void {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${parts.map(describe).join(' ')}\n`;
  append(line);
  if (echo === 'off') return;
  if (echo === 'stderr' || level !== 'info') console.error(line.trimEnd());
  else console.log(line.trimEnd());
}

export const log = {
  info: (...parts: unknown[]) => write('info', parts),
  warn: (...parts: unknown[]) => write('warn', parts),
  error: (...parts: unknown[]) => write('error', parts),
};
