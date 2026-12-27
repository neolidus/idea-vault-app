// Pure functions for reading and writing vault notes. The formats here follow CLAUDE.md in the vault.

export const STATUSES = [
  { id: 'new', label: 'New' },
  { id: 'in-progress', label: 'Working on it' },
  { id: 'done', label: 'Completed' },
  { id: 'dropped', label: 'Abandoned' },
];

// Used only if the vault has no category table.
const FALLBACK = [['Ideas/Other', 'Other Ideas'], ['Tasks', 'Tasks'], ['Reminders', 'Reminders'], ['Inbox', 'Inbox']];

const typeOf = folder => folder === 'Tasks' ? 'task' : folder === 'Reminders' ? 'reminder' : 'idea';

// Categories come from the table in CLAUDE.md, so one added there also appears in the app.
export function parseCategories(rules = '') {
  const rows = [...rules.matchAll(/^\|[^|\n]*\|\s*`([^`]+?)\/?`\s*\|\s*\[\[([^\]]+)\]\]\s*\|/gm)].map(m => [m[1], m[2]]);
  return (rows.length ? rows : FALLBACK).map(([folder, hub]) => ({ folder, hub, type: typeOf(folder) }));
}

function splitFrontmatter(text) {
  const m = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  return m ? { head: m[0], yaml: m[1], body: text.slice(m[0].length) } : null;
}

function normalStatus(s) {
  const v = (s || '').toLowerCase().replace(/[\s_]+/g, '-');
  return STATUSES.some(x => x.id === v) ? v : 'new';
}

export function parseNote(path, text) {
  const parts = splitFrontmatter(text);
  if (!parts) return null;
  const meta = {};
  for (const line of parts.yaml.split(/\r?\n/)) {
    const m = line.match(/^([\w-]+):\s*(.*?)(?:\s+#.*)?$/);
    if (m) meta[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  if (!['idea', 'task', 'reminder'].includes(meta.type)) return null;
  const file = path.split('/').pop().replace(/\.md$/, '');
  const body = parts.body.replace(/^\s*# .*(?:\r?\n|$)/, '').trim();
  const summary = (body.split(/\r?\n\s*\r?\n/)[0] || '').trim();
  return {
    path, title: file, type: meta.type, category: meta.category || 'Inbox', status: normalStatus(meta.status),
    created: meta.created || '', due: meta.due || '', summary: /^(#|[-*>] )/.test(summary) ? '' : summary, body,
  };
}

// Changes only the status line (and a task's own checkbox). Everything else stays byte for byte.
export function setStatus(text, status) {
  const parts = splitFrontmatter(text);
  if (!parts) throw new Error('This note has no settings block at the top, so its status can’t be saved.');
  let head = parts.head;
  if (/^status:/m.test(head)) head = head.replace(/^(status:[ \t]*)[^\s#]*/m, (_, a) => (a.endsWith(' ') ? a : a + ' ') + status);
  else head = head.replace(/^(\uFEFF?---(\r?\n))/, (_, a, nl) => a + 'status: ' + status + nl);
  let body = parts.body;
  if (/^type:\s*task\b/m.test(head)) {
    const from = body.search(/^## Idea\b/m);
    if (from >= 0) {
      const next = body.slice(from + 3).search(/^## /m);
      const to = next < 0 ? body.length : from + 3 + next;
      const box = status === 'done' ? '- [x]' : '- [ ]';
      body = body.slice(0, from) + body.slice(from, to).replace(/^- \[[ xX]\]/gm, box) + body.slice(to);
    }
  }
  return head + body;
}

export function cleanTitle(s) {
  return s.replace(/[:/\\#^[\]|*?"<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').trim().slice(0, 90).trim();
}

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
export function titleCase(s) {
  return s.split(' ').map((w, i) => i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function suggestTitle(text) {
  const first = text.trim().split(/\r?\n|[.!?।॥](?:\s|$)/)[0] || '';
  const words = cleanTitle(first).split(' ').filter(Boolean);
  let cut = words.slice(0, 8);
  while (words.length > 8 && cut.length > 3 && SMALL.has(cut.at(-1).toLowerCase())) cut.pop();
  return titleCase(cut.join(' ').replace(/[,;]+$/, ''));
}

export function uniqueTitle(title, paths) {
  const taken = new Set(paths.map(p => p.split('/').pop().replace(/\.md$/, '').normalize('NFC').toLowerCase()));
  if (!taken.has(title.normalize('NFC').toLowerCase())) return title;
  for (let n = 2; ; n++) if (!taken.has(`${title} ${n}`.normalize('NFC').toLowerCase())) return `${title} ${n}`;
}

export function summarise(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const s = (flat.match(/^.*?[.!?।॥](?=\s|$)/) || [flat])[0];
  return s.length > 160 ? s.slice(0, 157).replace(/\s+\S*$/, '') + '…' : s;
}

export function buildNote({ title, text, category, created, due }) {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  const yaml = ['type: ' + category.type, 'category: ' + category.hub, 'status: new', 'created: ' + created];
  if (due) yaml.push('due: ' + due);
  yaml.push('tags: []');
  const idea = category.type === 'task' ? '- [ ] ' + clean.replace(/\n+/g, ' ') : clean;
  return `---\n${yaml.join('\n')}\n---\n# ${title}\n\n${summarise(clean)}\n\n## Idea\n${idea}\n\n` +
    `## Original words\n${clean.split('\n').map(l => ('> ' + l).trimEnd()).join('\n')}\n\n## Connections\n- [[${category.hub}]] — hub\n`;
}

export const listLine = (title, summary, date) => `- [[${title}]] — ${summary.replace(/[[\]]/g, '').replace(/\.$/, '')} (${date})`;

// Adds a line at the end of a "## Heading" section, before the blank lines that close it.
export function insertUnder(text, heading, line) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex(l => l.trim() === '## ' + heading);
  if (at < 0) return text.trimEnd() + `${nl}${nl}## ${heading}${nl}${line}${nl}`;
  let end = lines.findIndex((l, i) => i > at && /^##? /.test(l));
  if (end < 0) end = lines.length;
  while (end > at + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, line);
  const out = lines.join(nl);
  return out.endsWith(nl) ? out : out + nl;
}

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export { esc };

function inline(s) {
  return esc(s)
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, l) => `<button type="button" class="link" data-note="${t}">${l || t}</button>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

// Small Markdown renderer. All note text is escaped first, so a note can never run code in the app.
export function renderMarkdown(md) {
  const out = []; let list = null, para = [], quote = [];
  const flushP = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const flushQ = () => { if (quote.length) out.push(`<blockquote>${quote.join('\n').split(/\n\s*\n/).map(p => `<p>${inline(p.trim())}</p>`).join('')}</blockquote>`); quote = []; };
  const flushL = () => { if (list) out.push(`<${list.tag}>${list.items.join('')}</${list.tag}>`); list = null; };
  for (const line of md.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^>\s?(.*)$/))) { flushP(); flushL(); quote.push(m[1]); continue; }
    if (!line.trim()) { flushP(); if (quote.length) quote.push(''); continue; }
    flushQ();
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flushP(); flushL(); out.push(`<h3>${inline(m[2])}</h3>`); continue; }
    if ((m = line.match(/^\s*(?:([-*])|(\d+)[.)])\s+(.*)$/))) {
      flushP(); const tag = m[1] ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushL();
      list ||= { tag, items: [] };
      const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
      list.items.push(box ? `<li class="box${box[1] === ' ' ? '' : ' ticked'}">${inline(box[2])}</li>` : `<li>${inline(m[3])}</li>`);
      continue;
    }
    flushL(); para.push(line.trim());
  }
  flushP(); flushQ(); flushL();
  return out.join('\n');
}
