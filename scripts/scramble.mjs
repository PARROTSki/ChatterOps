// The server's address as scripts/build.mjs writes it into the program: each byte XORed with a fixed word, then base64,
// then reversed. Not encryption: only so the address isn't plain text inside the program. src/main/server.ts undoes it
// (test/unit/server.test.ts checks the two agree).
const KEY = 'ChatterOps';

export function scramble(text) {
  const bytes = Buffer.from(text, 'utf8');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
  return [...bytes.toString('base64')].reverse().join('');
}
