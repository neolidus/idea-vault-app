import test from 'node:test'; import assert from 'node:assert/strict';
import { Safe } from '../lock.js';
const memory = () => { const m = new Map(); return { m, get: (k, d = null) => m.has(k) ? JSON.parse(m.get(k)) : d, set: (k, v) => (m.set(k, JSON.stringify(v)), true), drop: k => void m.delete(k) }; };
const device = () => { let key; return { read: async () => key, make: async () => key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), drop: async () => { key = undefined; } }; };
const account = { repo: 'test/vault', token: 'SECRET-TOKEN', branch: 'main' };
async function made() { const store = memory(), dev = device(), safe = new Safe(store, dev); assert.equal(await safe.create('correct horse', { account, draft: { text: 'my draft ਪੰਜਾਬੀ' } }), true); return { store, dev, safe }; }

test('nothing readable is kept, and the right passcode brings it all back', async () => {
  const { store, dev } = await made(), raw = [...store.m.values()].join();
  for (const word of ['SECRET', 'test/vault', 'draft', 'horse']) assert.ok(!raw.includes(word), word);
  const again = new Safe(store, dev); assert.ok(again.made && !again.open);
  assert.equal(await again.unlock('correct horse'), 'open');
  assert.deepEqual(await again.get('account'), account); assert.equal((await again.get('draft')).text, 'my draft ਪੰਜਾਬੀ');
});
test('a wrong passcode opens nothing', async () => {
  const { store, dev } = await made(), again = new Safe(store, dev);
  assert.equal(await again.unlock('correct hors'), 'wrong'); assert.ok(!again.open); assert.equal(await again.get('account'), null);
});
test('a copy of the saved data does not open on another device, even with the passcode', async () => {
  const { store } = await made(), other = device();
  assert.equal(await new Safe(store, other).unlock('correct horse'), 'gone');
  await other.make(); assert.equal(await new Safe(store, other).unlock('correct horse'), 'wrong');
});
test('changed or swapped items are refused', async () => {
  const { store, safe } = await made();
  store.set('safe.draft', store.get('safe.account')); assert.equal(await safe.get('draft', 'none'), 'none');
  const box = store.get('safe.account'); box.data = (box.data[0] === 'A' ? 'B' : 'A') + box.data.slice(1); store.set('safe.account', box); assert.equal(await safe.get('account'), null);
});
test('the newest save wins, and a removal after it stays removed', async () => {
  const { safe } = await made();
  for (let i = 0; i < 20; i++) safe.set('draft', { i }); await safe.settled(); assert.deepEqual(await safe.get('draft'), { i: 19 });
  safe.set('draft', { i: 'late' }); safe.drop('draft'); await safe.settled(); assert.equal(await safe.get('draft'), null);
});
test('if the browser has no room, no half-made lock is left', async () => {
  const store = memory(), set = store.set; store.set = (k, v) => k !== 'lock' && set(k, v);
  const safe = new Safe(store, device()); assert.equal(await safe.create('correct horse', { account }), false); assert.ok(!safe.made && !safe.open);
});
test('disconnecting removes everything, including the browser’s half', async () => {
  const { store, dev, safe } = await made(); store.set('accent', 'pink');
  await safe.erase(); assert.deepEqual([...store.m.keys()], ['accent']); assert.equal(await dev.read(), undefined);
});
