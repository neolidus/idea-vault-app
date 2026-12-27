// Keeps the GitHub key, the offline notes and any draft scrambled on this device, behind a passcode.
// Opening them takes the passcode and a second key that this browser holds and will not hand out. So a copy of the saved
// data is useless by itself, and guesses can only be made on this device. It does not protect ideas while the app is
// unlocked, or against someone who can publish changes to this app's web address.
const ROUNDS = 600000;
const bytes = n => crypto.getRandomValues(new Uint8Array(n));
const utf8 = s => new TextEncoder().encode(s);
const pack = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// The browser's own half of the lock. `extractable: false` means no page, not even this one, can read it out.
const db = run => new Promise((yes, no) => {
  const open = indexedDB.open('ideas-lock', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('keys', 'readwrite'), req = run(tx.objectStore('keys'));
    tx.oncomplete = () => { open.result.close(); yes(req.result); };
    tx.onerror = tx.onabort = () => { open.result.close(); no(tx.error); };
  };
});
export const deviceKey = {
  read: () => db(s => s.get('device')),
  make: async () => {
    const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    await db(s => s.put(key, 'device')); return key;
  },
  drop: () => db(s => s.delete('device')),
};

async function passKey(passcode, salt, device) {
  const base = await crypto.subtle.importKey('raw', utf8(passcode.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const slow = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 256);
  return crypto.subtle.importKey('raw', await crypto.subtle.sign('HMAC', device, slow), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const aes = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
// The name is sealed in with the value, so one saved item can't be swapped for another.
async function seal(key, name, data) { const iv = bytes(12); return { iv: pack(iv), data: pack(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(name) }, key, data)) }; }
const unseal = (key, name, box) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: unpack(box.iv), additionalData: utf8(name) }, key, unpack(box.data));

export class Safe {
  #key = null; #queue = Promise.resolve();
  constructor(store, device = deviceKey) { this.store = store; this.device = device; }

  get made() { return !!this.store.get('lock') && !!this.store.get('safe.account'); }
  get open() { return !!this.#key; }

  // Seals `items` first and writes the lock last, so stopping halfway never leaves a lock without its contents.
  async create(passcode, items) {
    const device = await this.device.make(), salt = bytes(16), raw = bytes(32), key = await aes(raw);
    const lock = { salt: pack(salt), ...await seal(await passKey(passcode, salt, device), 'lock', raw) };
    const sealed = []; for (const [name, value] of Object.entries(items)) sealed.push([name, await seal(key, name, utf8(JSON.stringify(value)))]);
    this.store.drop('lock');
    for (const [name, box] of sealed) if (!this.store.set('safe.' + name, box)) return false;
    if (!this.store.set('lock', lock)) return false;
    this.#key = key; return true;
  }

  // 'open', 'wrong' (passcode), or 'gone' when the browser has lost its half and only connecting again will help.
  async unlock(passcode) {
    const lock = this.store.get('lock'), device = await this.device.read();
    if (!lock || !device) return 'gone';
    let raw;
    try { raw = await unseal(await passKey(passcode, unpack(lock.salt), device), 'lock', lock); } catch { return 'wrong'; }
    this.#key = await aes(raw); return 'open';
  }

  async get(name, fallback = null) {
    const box = this.store.get('safe.' + name); if (!box) return fallback;
    try { return JSON.parse(new TextDecoder().decode(await unseal(this.#key, name, box))); } catch { return fallback; }
  }

  // Saves and removals run in the order they were asked for, so an old draft can't land after a newer one.
  #next(job) { const run = this.#queue.then(job); this.#queue = run.catch(() => {}); return run; }
  set(name, value) { const text = utf8(JSON.stringify(value)); return this.#next(async () => this.store.set('safe.' + name, await seal(this.#key, name, text))); }
  drop(name) { return this.#next(() => this.store.drop('safe.' + name)); }
  settled() { return this.#queue; }

  async erase() {
    await this.#queue; this.#key = null;
    for (const k of ['lock', 'safe.account', 'safe.cache', 'safe.draft', 'account', 'cache', 'draft']) this.store.drop(k);
    await this.device.drop().catch(() => {});
  }
}
