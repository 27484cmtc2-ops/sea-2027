// Unlocks data/trip.enc.json (made by tools/lock.mjs) with the passphrase.
// The passphrase itself is never stored: after the first unlock, this phone keeps only
// the unlocking key (in localStorage), so it opens straight away next time, offline too.

const KEY_STORE = 'trip-key';
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));

async function deriveKey(passphrase, box) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(box.salt), iterations: box.iterations },
    base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}

async function open(box, key) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// Try the key saved on this phone. Returns the trip, or null if there's none / it no longer fits.
export async function unlockWithSavedKey(box) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY_STORE)); } catch {}
  if (!saved || saved.salt !== box.salt) return null;
  try {
    const key = await crypto.subtle.importKey('raw', fromB64(saved.key), 'AES-GCM', false, ['decrypt']);
    return await open(box, key);
  } catch { forgetKey(); return null; } // passphrase was changed
}

// Try a typed passphrase. Returns the trip (and remembers the key), or throws if it's wrong.
export async function unlockWithPassphrase(box, passphrase) {
  const key = await deriveKey(passphrase.trim(), box);
  const trip = await open(box, key); // throws on a wrong passphrase
  try { localStorage.setItem(KEY_STORE, JSON.stringify({ salt: box.salt, key: toB64(await crypto.subtle.exportKey('raw', key)) })); } catch {}
  return trip;
}

export function forgetKey() { try { localStorage.removeItem(KEY_STORE); } catch {} }
