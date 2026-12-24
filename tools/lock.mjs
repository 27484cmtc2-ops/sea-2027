// Locks the trip data so it can live on a public website.
//
//   node tools/lock.mjs
//
// Reads  private/trip.json        (the real trip details — never upload this folder)
//        private/passphrase.txt   (the passphrase, one line — never upload this either)
// Writes data/trip.enc.json       (scrambled; safe to upload)
//
// The scrambling is AES-256-GCM with a key made from the passphrase (PBKDF2-SHA256,
// 600,000 rounds), the same as js/crypto.js does in the browser to unlock it.
// The salt is kept between runs, so phones that already unlocked stay unlocked
// after you update the trip. Change the passphrase → phones ask for the new one.
import { readFile, writeFile } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';

const ITERATIONS = 600000;
const b64 = buf => Buffer.from(buf).toString('base64');

const trip = await readFile('private/trip.json', 'utf8');
const parsed = JSON.parse(trip); // stop here if the JSON has a typo
// Every dated to-do must still match one of its stop's to-dos, or it would silently go missing.
for (const s of parsed.stops || []) for (const d of s.dates || []) {
  if (![d.by, d.from ?? d.by].every(x => /^\d{4}-\d{2}-\d{2}$/.test(x))) throw new Error(`${s.id}: "${d.todo}" needs dates like 2030-01-31.`);
  if ((s.todo || []).filter(t => t.startsWith(d.todo)).length !== 1) throw new Error(`${s.id}: "${d.todo}" should match exactly one to-do. Fix or remove it in "dates".`);
}
const passphrase = (await readFile('private/passphrase.txt', 'utf8')).trim();
if (passphrase.length < 12) throw new Error('Passphrase is too short (12+ characters).');

let salt;
try { salt = Buffer.from(JSON.parse(await readFile('data/trip.enc.json', 'utf8')).salt, 'base64'); }
catch { salt = crypto.getRandomValues(new Uint8Array(16)); }

const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey(
  { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
  base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(trip));

await writeFile('data/trip.enc.json', JSON.stringify({
  v: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data)
}) + '\n');
console.log('Locked: data/trip.enc.json written. Upload that file (not the private folder).');
