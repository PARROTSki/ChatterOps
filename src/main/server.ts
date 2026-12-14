/*
  The server ChatterOps keeps its data on. Its address is built in, scrambled (scripts/build.mjs, scripts/scramble.mjs),
  so it's never plain text in this repository or in the program. Nobody types it, and the app never shows it or keeps it
  on the computer: what's kept is a short fingerprint of it (serverKey). A development copy can be pointed at another
  server with CHATTEROPS_SERVER when it runs (src/main/env.ts).
*/
import { createHash } from 'node:crypto';

declare const __CHATTEROPS_SERVER__: string | undefined;

const KEY = 'ChatterOps';

/** The reverse of scripts/scramble.mjs. */
export function unscramble(text: string): string {
  const bytes = Buffer.from([...text].reverse().join(''), 'base64');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
  return bytes.toString('utf8');
}

/** The address built into this copy; null when it was built without one, or when the source runs as it is (tests). */
export function builtInServer(): string | null {
  const scrambled = typeof __CHATTEROPS_SERVER__ === 'string' ? __CHATTEROPS_SERVER__ : '';
  return scrambled ? unscramble(scrambled) : null;
}

/** What's kept on this computer in place of the address (the token, the account's things belong to one server). */
export function serverKey(url: string | null): string {
  return `s-${createHash('sha256')
    .update(url ?? '')
    .digest('hex')
    .slice(0, 16)}`;
}
