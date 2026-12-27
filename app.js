import { Vault } from './github.js';
import { Safe } from './lock.js';
import { STATUSES, parseCategories, parseNote, setStatus, cleanTitle, titleCase, suggestTitle, uniqueTitle, summarise, buildNote, listLine, insertUnder, renderMarkdown, esc } from './vault.js';

// Never run inside another website's page, where taps could be tricked. GitHub Pages can't send the header that forbids this.
if (window.top !== window.self) { document.body.replaceChildren(); throw new Error('Open this app on its own.'); }

const $ = id => document.getElementById(id);
const store = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem('ideas.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ideas.' + k, JSON.stringify(v)); return true; } catch { return false; } },
  drop(k) { localStorage.removeItem('ideas.' + k); },
};
const safe = new Safe(store); // the key, the offline notes and any draft go only in here
const label = id => STATUSES.find(s => s.id === id).label;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const niceDate = s => /^\d{4}-\d\d-\d\d$/.test(s) ? new Date(s + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: s.startsWith(String(new Date().getFullYear())) ? undefined : 'numeric' }) : s;
const ICON = {
  new: '<circle cx="12" cy="12" r="9.5"/>',
  'in-progress': '<circle cx="12" cy="12" r="9.5"/><path class="half" d="M12 6a6 6 0 0 1 0 12z"/>',
  done: '<circle cx="12" cy="12" r="9.5"/><path d="M7.800 12.400l3 3 5.600-6.400"/>',
  dropped: '<circle cx="12" cy="12" r="9.5"/><path d="M8.800 8.800l6.400 6.400m0-6.400l-6.400 6.400"/>',
};
const mark = (status, pop) => `<svg class="mark ${status}${pop ? ' pop' : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICON[status]}</svg>`;
const CLOSE = `<button type="button" class="round glass" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.500 6.500l11 11m0-11l-11 11"/></svg></button>`;
const ACCENTS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'mint', 'silver'];
const setAccent = a => { document.documentElement.dataset.accent = ACCENTS.includes(a) ? a : 'blue'; };
setAccent(store.get('accent'));

let vault, notes = [], categories = parseCategories(), head = null, filter = 'all', category = '', openPath = null, justSet = null;
let lastSync = 0, syncError = '', syncing = null;
let kept = {}; // the unsaved draft
const pending = new Map(); // path -> status being saved
let writes = Promise.resolve(); // saves run one after another
const statusOf = n => pending.get(n.path) ?? n.status;

/* ---------- Sync ---------- */
function take({ head: h, texts }) {
  head = h;
  categories = parseCategories(texts['CLAUDE.md']);
  notes = Object.entries(texts).filter(([p]) => !p.startsWith('Hubs/')).map(([p, t]) => parseNote(p, t)).filter(Boolean)
    .sort((a, b) => b.created.localeCompare(a.created) || a.title.localeCompare(b.title));
}

function sync() {
  return syncing ||= (async () => {
    const v = vault;
    showSync();
    try {
      const h = await v.head();
      if (h !== head) {
        const data = await v.load(h);
        if (v !== vault) return;
        take(data); safe.set('cache', { repo: v.repo, ...data, blobs: v.blobs }).catch(() => {}); render();
      }
      lastSync = Date.now(); syncError = '';
    } catch (e) { if (v === vault) syncError = e.message; }
    finally { syncing = null; showSync(); }
  })();
}

function showSync() {
  const el = $('sync'); el.classList.toggle('bad', !!syncError && !syncing);
  const mins = Math.floor((Date.now() - lastSync) / 60000);
  el.textContent = syncing ? 'Checking…' : syncError ? 'Not synced' : mins < 1 ? 'Up to date' : `Checked ${mins} min ago`;
  if (!notes.length) render();
}

const save = job => { const run = writes.then(job); writes = run.catch(() => {}); return run; };

async function changeStatus(path, status) {
  const note = notes.find(n => n.path === path);
  if (!note || statusOf(note) === status) return;
  pending.set(path, status); justSet = path; render(); refreshDetail(); justSet = null;
  try {
    await save(() => vault.commit(async ({ read }) => {
      const text = await read(path);
      if (text === null) throw new Error('This note was moved or renamed. Refresh and try again.');
      const next = setStatus(text, status);
      return next === text ? null : { message: 'Update: ' + note.title, files: { [path]: next } };
    }));
    note.status = status; toast(`Moved to ${label(status)}`);
    await syncing; await sync();
  } catch (e) { toast('Status not saved. ' + e.message); }
  finally { if (pending.get(path) === status) pending.delete(path); render(); refreshDetail(); }
}

async function addIdea({ text, title, hub, due }) {
  const cat = categories.find(c => c.hub === hub), created = today();
  const wanted = titleCase(cleanTitle(title)) || suggestTitle(text) || `Idea ${created}`;
  let saved;
  await save(() => vault.commit(async ({ paths, read }) => {
    // If an earlier try did reach GitHub but the reply was lost, don't save the idea twice.
    const same = `${cat.folder}/${wanted}.md`;
    if (paths.includes(same) && await read(same) === buildNote({ title: wanted, text, category: cat, created, due })) { saved = same; return null; }
    const name = uniqueTitle(wanted, paths), line = listLine(name, summarise(text), created);
    const files = {}; saved = `${cat.folder}/${name}.md`;
    files[saved] = buildNote({ title: name, text, category: cat, created, due });
    const hubPath = `Hubs/${cat.hub}.md`, hubText = await read(hubPath), index = await read('index.md');
    if (hubText !== null) files[hubPath] = insertUnder(hubText, 'Notes', line);
    if (index !== null) files['index.md'] = insertUnder(index, cat.hub, line);
    return { message: 'Add idea: ' + name, files };
  }));
  return saved;
}

/* ---------- Screens ---------- */
function render() {
  const q = $('search').value.trim().toLowerCase();
  const present = [...new Set([...categories.map(c => c.hub), ...notes.map(n => n.category)])].filter(c => notes.some(n => n.category === c));
  if (category && !present.includes(category)) category = '';
  $('category').innerHTML = `<option value="">All categories</option>` + present.map(c => `<option${c === category ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('category-button').classList.toggle('tinted', !!category);
  const base = notes.filter(n => (!category || n.category === category) && (!q || (n.title + ' ' + n.body + ' ' + n.category).toLowerCase().includes(q)));
  const count = id => id === 'all' ? base.length : base.filter(n => statusOf(n) === id).length;
  $('tabs').innerHTML = [{ id: 'all', label: 'All' }, ...STATUSES].map(s => `<button type="button" data-filter="${s.id}" aria-pressed="${filter === s.id}">${s.label}<span>${count(s.id)}</span></button>`).join('');
  const shown = base.filter(n => filter === 'all' || statusOf(n) === filter);
  const row = n => `<li class="is-${statusOf(n)}${pending.has(n.path) ? ' saving' : ''}"><button type="button" class="mark-button" data-status="${esc(n.path)}" aria-label="${label(statusOf(n))}. Change status of ${esc(n.title)}">${mark(statusOf(n), justSet === n.path)}</button><button type="button" class="open" data-open="${esc(n.path)}"><b>${esc(n.title)}</b>${n.summary ? `<small>${esc(n.summary)}</small>` : ''}<i>${n.due ? 'Due ' + esc(niceDate(n.due)) : esc(niceDate(n.created))}</i></button></li>`;
  $('list').innerHTML = shown.length
    ? present.filter(c => shown.some(n => n.category === c)).map(c => `<section><h2>${esc(c)}</h2><ul class="group">${shown.filter(n => n.category === c).map(row).join('')}</ul></section>`).join('')
    : empty(q);
}

function empty(q) {
  if (syncError && !notes.length) return `<div class="empty"><b>Ideas not loaded</b>${esc(syncError)}<br><button type="button" data-retry>Try again</button></div>`;
  if (!lastSync && !notes.length) return `<div class="empty">Loading your ideas…</div>`;
  if (q) return `<div class="empty"><b>No matches</b>Nothing here contains “${esc(q)}”.<br><button type="button" data-reset>Show all ideas</button></div>`;
  if (filter !== 'all') return `<div class="empty"><b>Nothing in ${label(filter)}</b>Tap the circle beside an idea to change its status.<br><button type="button" data-reset>Show all ideas</button></div>`;
  return `<div class="empty"><b>Your vault is empty</b>Add your first idea below.</div>`;
}

function show(dialog) { if (!dialog.open) dialog.showModal(); }

function detailHtml(n) {
  const s = statusOf(n);
  return `<div class="bar">${CLOSE}</div><div class="content"><h2 id="detail-title" class="note-title" tabindex="-1">${esc(n.title)}</h2>
  <p class="where">${esc(n.category)}, added ${esc(niceDate(n.created))}${n.due ? `, due ${esc(niceDate(n.due))}` : ''}</p>
  <button type="button" class="status-now" data-status="${esc(n.path)}">${mark(s, justSet === n.path)}${label(s)}<em>${pending.has(n.path) ? 'Saving…' : 'Change'}</em></button>
  <div class="prose">${renderMarkdown(n.body)}</div></div>`;
}
function refreshDetail() {
  if (!$('detail').open) return;
  const n = notes.find(x => x.path === openPath); if (!n) return;
  const at = $('detail').scrollTop; $('detail').innerHTML = detailHtml(n); $('detail').scrollTop = at;
}
function openNote(path) {
  const n = notes.find(x => x.path === path); if (!n) return;
  openPath = path; $('detail').innerHTML = detailHtml(n); show($('detail')); $('detail').scrollTop = 0; $('detail-title').focus({ preventScroll: true });
}
function openStatus(path) {
  const n = notes.find(x => x.path === path); if (!n) return;
  $('status').innerHTML = `<h2 id="status-title">${esc(n.title)}</h2>` + STATUSES.map(s => `<button type="button" class="row-button" data-set="${s.id}" data-path="${esc(path)}" aria-pressed="${statusOf(n) === s.id}">${mark(s.id)}${s.label}${statusOf(n) === s.id ? '<svg class="check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7"/></svg>' : ''}</button>`).join('') + `<button type="button" class="row-button center" data-close>Cancel</button>`;
  show($('status'));
}

/* ---------- Adding ---------- */
const draft = () => ({ text: $('text').value, title: $('title').value, hub: document.querySelector('[name=cat]:checked')?.value, due: $('due').value });
function dueRow() {
  const type = categories.find(c => c.hub === draft().hub)?.type;
  $('due-row').hidden = type !== 'reminder' && type !== 'task';
  $('due').required = type === 'reminder';
}
function openAdd() {
  const d = kept;
  const pick = categories.some(c => c.hub === d.hub) ? d.hub : category && categories.some(c => c.hub === category) ? category : categories.at(-1).hub;
  $('cats').innerHTML = categories.map(c => `<label><input type="radio" name="cat" value="${esc(c.hub)}"${c.hub === pick ? ' checked' : ''}><span>${c.hub === 'Inbox' ? 'Not sure yet' : esc(c.hub)}</span></label>`).join('');
  $('text').value = d.text || ''; $('title').value = d.title || ''; $('due').value = d.due || '';
  $('title').placeholder = suggestTitle($('text').value) || 'Made from your first words';
  $('add-error').hidden = true; dueRow(); show($('add')); $('text').focus();
}
$('add-form').addEventListener('input', () => { kept = draft(); safe.set('draft', kept).catch(() => {}); $('title').placeholder = suggestTitle($('text').value) || 'Made from your first words'; dueRow(); });
$('add-form').addEventListener('submit', async e => {
  e.preventDefault();
  const d = draft(); if (!d.text.trim()) return;
  if ($('due-row').hidden) d.due = '';
  $('save').disabled = true; $('add-title').textContent = 'Saving…'; $('add-error').hidden = true;
  try {
    const path = await addIdea(d);
    kept = {}; safe.drop('draft'); $('add').close(); filter = 'all'; category = ''; $('search').value = '';
    await syncing; await sync(); render();
    toast('Idea saved');
    document.querySelector(`[data-open="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'center' });
  } catch (err) { $('add-error').textContent = `Not saved. ${err.message} Your text is kept here.`; $('add-error').hidden = false; $('add').scrollTop = 0; }
  finally { $('save').disabled = false; $('add-title').textContent = 'New idea'; }
});

/* ---------- Taps ---------- */
document.addEventListener('click', e => {
  if (e.target instanceof HTMLDialogElement && e.target.classList.contains('mini')) { const r = e.target.getBoundingClientRect(); if (e.clientY < r.top) e.target.close(); return; }
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if ('close' in d) b.closest('dialog').close();
  else if (d.filter) { filter = d.filter; render(); scrollTo(0, 0); }
  else if (d.set) { $('status').close(); changeStatus(d.path, d.set); }
  else if (d.status) openStatus(d.status);
  else if (d.open) openNote(d.open);
  else if (d.note) {
    const n = notes.find(x => x.title === d.note);
    if (n) openNote(n.path);
    else if (notes.some(x => x.category === d.note)) { $('detail').close(); category = d.note; filter = 'all'; $('search').value = ''; render(); scrollTo(0, 0); }
    else toast('That note is not an idea, so it opens only in the vault.');
  }
  else if (d.pick) { setAccent(d.pick); store.set('accent', d.pick); drawAccents(); $('accents').querySelector('[aria-pressed=true]').focus(); }
  else if ('retry' in d) sync();
  else if ('reset' in d) { filter = 'all'; category = ''; $('search').value = ''; render(); }
});
$('sync').addEventListener('click', async () => { await sync(); if (syncError) toast(syncError); });
$('open-add').addEventListener('click', openAdd);
function drawAccents() { $('accents').innerHTML = ACCENTS.map(a => `<button type="button" data-accent="${a}" data-pick="${a}" aria-label="${a}" aria-pressed="${document.documentElement.dataset.accent === a}"></button>`).join(''); }
$('open-settings').addEventListener('click', () => { drawAccents(); $('settings-repo').textContent = vault.repo; show($('settings')); });
$('search').addEventListener('input', render);
$('category').addEventListener('change', e => { category = e.target.value; render(); });

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; if (t.showPopover) { t.popover = 'manual'; t.hidePopover?.(); t.showPopover(); } t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4500); }

/* ---------- Passcode ---------- */
const NO_ROOM = 'This browser won’t let the app keep your key. Turn off Private Browsing and try again.';
let choosing = null; // the account waiting for a new passcode, or null when unlocking
function showLock(account = null) {
  choosing = account;
  $('app').hidden = $('setup').hidden = true; $('lock').hidden = false; $('lock-error').hidden = true;
  $('lock-title').textContent = account ? 'Choose a passcode' : 'Unlock your ideas';
  $('lock-text').textContent = account ? 'It locks your GitHub key, offline ideas and drafts on this device. Nobody can reset it for you. If you forget it, you connect again with a new key.' : 'Enter the passcode you chose for this app.';
  $('passcode').autocomplete = account ? 'new-password' : 'current-password'; $('passcode').value = $('again').value = '';
  $('again-row').hidden = !account; $('again').required = !!account; $('forgot').hidden = !!account;
  $('lock-go').textContent = account ? 'Lock and continue' : 'Unlock';
  $('passcode').focus();
}
$('lock-form').addEventListener('submit', async e => {
  e.preventDefault();
  const pass = $('passcode').value, fail = m => { $('lock-error').textContent = m; $('lock-error').hidden = false; };
  $('lock-error').hidden = true;
  if (choosing && pass.length < 6) return fail('Use at least 6 characters.');
  if (choosing && pass !== $('again').value) return fail('The two passcodes don’t match.');
  $('lock-go').disabled = true;
  try {
    let account = choosing;
    if (account) {
      const old = store.get('draft');
      if (!await safe.create(pass, { account, ...(old && { draft: old }) })) throw new Error(NO_ROOM);
      if ((await safe.get('account'))?.token !== account.token) throw new Error('The lock could not be checked. Try again.');
      for (const k of ['account', 'cache', 'draft']) store.drop(k); // the unlocked copies older versions kept
    } else {
      const result = await safe.unlock(pass);
      if (result === 'wrong') { $('passcode').select(); return fail('That passcode isn’t right.'); }
      account = result === 'open' ? await safe.get('account') : null;
      if (!account) return fail('This browser has lost its part of the lock. Tap “Forgot passcode?” and connect again. Your ideas are safe in GitHub.');
    }
    kept = await safe.get('draft', {}); $('passcode').value = $('again').value = ''; choosing = null;
    await start(account);
  } catch (x) { fail(x.message || 'This browser can’t lock your key. Turn off Private Browsing and try again.'); }
  finally { $('lock-go').disabled = false; }
});
$('forgot').addEventListener('click', async () => {
  if (!confirm('Remove the key from this device and connect again? Saved ideas stay in GitHub. An unsaved draft is lost. Then delete the old key on GitHub.')) return;
  await safe.erase(); showSetup();
});
// Starting the page again is the surest way to forget everything it had open.
async function lockNow() { document.body.hidden = true; await Promise.race([writes.then(() => safe.settled()), new Promise(r => setTimeout(r, 25000))]); location.reload(); }
$('lock-now').addEventListener('click', lockNow);

/* ---------- Connecting ---------- */
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname); // the pretend GitHub in test/
function showSetup(repo = '') { $('app').hidden = $('lock').hidden = true; $('setup').hidden = false; $('repo').value = repo; $('token').value = ''; $('setup-cancel').hidden = !vault; }
$('setup-cancel').addEventListener('click', () => { $('setup').hidden = true; $('app').hidden = false; });
$('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter ?? $('setup-form').querySelector('button'), err = $('setup-error'); err.hidden = true;
  const repo = $('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, ''), token = $('token').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { err.textContent = 'Write the repository as owner/repository.'; err.hidden = false; return; }
  if (!/^github_pat_/.test(token) && !(isLocal && token === 'test-key')) { err.textContent = 'That key could open more than your vault, so the app won’t keep it. Make a fine-grained token, which starts with github_pat_.'; err.hidden = false; return; }
  btn.disabled = true; btn.textContent = 'Connecting…';
  try {
    const branch = await new Vault({ repo, token }).defaultBranch();
    const account = { repo, token, branch };
    if (!safe.open) { showLock(account); return; } // first time: choose a passcode before anything is kept
    if (!await safe.set('account', account)) throw new Error(NO_ROOM);
    safe.drop('cache'); head = null; notes = []; lastSync = 0; await start(account);
  } catch (x) { err.textContent = x.status === 401 ? 'GitHub didn’t accept that key. Copy it again in full.' : x.message; err.hidden = false; }
  finally { btn.disabled = false; btn.textContent = 'Connect vault'; }
});
$('change-key').addEventListener('click', () => { $('settings').close(); showSetup(vault.repo); });
$('disconnect').addEventListener('click', async () => {
  if (!confirm('Disconnect this device? Your ideas stay in GitHub. The key and any unsaved draft are removed from this device. The key itself still works until you delete it on GitHub.')) return;
  $('settings').close(); vault = null; notes = []; kept = {}; head = null; await safe.erase(); showSetup();
});

async function start(account) {
  const c = await safe.get('cache'); const cached = c?.repo === account.repo ? c : null;
  vault = new Vault(account, cached?.blobs); syncError = '';
  if (cached) take(cached);
  $('setup').hidden = $('lock').hidden = true; $('app').hidden = false; render(); sync();
}

// Shade the top edge once content scrolls under it, and lift the bottom bar above the iPhone keyboard.
addEventListener('scroll', () => $('app').classList.toggle('scrolled', scrollY > 70), { passive: true });
const vv = window.visualViewport;
const lift = () => document.documentElement.style.setProperty('--kb', (vv.scale > 1.05 ? 0 : Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))) + 'px');
if (vv) { vv.addEventListener('resize', lift); vv.addEventListener('scroll', lift); }

const LOCK_AFTER = 5 * 60000; let left = 0; // locks itself after five minutes away
const awake = () => {
  if (document.visibilityState !== 'visible') { left ||= Date.now(); return; }
  const away = left ? Date.now() - left : 0; left = 0;
  if (!vault) return;
  if (away >= LOCK_AFTER) lockNow(); else sync();
};
document.addEventListener('visibilitychange', awake); addEventListener('online', awake); addEventListener('pageshow', e => e.persisted && awake());
setInterval(awake, 60000);
const old = store.get('account'); // from before the app had a lock
old?.token ? showLock(old) : safe.made ? showLock() : showSetup();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
