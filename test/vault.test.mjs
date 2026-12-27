import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../vault.js';

const note = `---\ntype: idea\ncategory: Garden Films\nstatus: new           # new | in-progress | done | dropped\ncreated: 2026-12-26\ntags: [x]\n---\n# Night Calm\n\nA short summary.\n\n## Idea\n- One\n\nstatus: new\n\n## Original words\n> hello\n`;
const table = '| Kind | Folder | Hub |\n|---|---|---|\n| Films | `Ideas/Garden Films/` | [[Garden Films]] |\n| To-dos | `Tasks/` | [[Tasks]] |\n| Can\'t tell | `Inbox/` | [[Inbox]] |';
const cat = v.parseCategories(table);

test('reads a note', () => {
  const n = v.parseNote('Ideas/Garden Films/Night Calm.md', note);
  assert.deepEqual([n.title, n.status, n.category, n.summary], ['Night Calm', 'new', 'Garden Films', 'A short summary.']);
  assert.equal(v.parseNote('Hubs/Home.md', '---\ntype: hub\n---\n# Home'), null);
});
test('changing status touches only the status line', () => {
  const out = v.setStatus(note, 'in-progress');
  assert.equal(out, note.replace('status: new  ', 'status: in-progress  '));
  assert.equal(v.setStatus(out, 'new'), note);
});
test('status survives Windows line endings, empty and missing values', () => {
  const crlf = note.replace(/\n/g, '\r\n');
  assert.equal(v.setStatus(crlf, 'done'), crlf.replace('status: new', 'status: done'));
  assert.match(v.setStatus('---\ntype: idea\nstatus:\ncreated: x\n---\nx', 'done'), /^---\ntype: idea\nstatus: done\ncreated: x\n/);
  assert.match(v.setStatus('---\ntype: idea\n---\nx', 'done'), /^---\nstatus: done\ntype: idea\n---\nx$/);
});
test('finishing a task ticks its box, reopening clears it', () => {
  const t = v.buildNote({ title: 'Call Bank', text: 'Call the bank', category: cat.find(c => c.hub === 'Tasks'), created: '2026-12-26', due: '' });
  assert.match(t, /- \[ \] Call the bank/);
  const d = v.setStatus(t, 'done'); assert.match(d, /- \[x\] Call the bank/); assert.equal(v.setStatus(d, 'new'), t);
});
test('categories come from the rules table', () => {
  assert.deepEqual(cat.map(c => [c.folder, c.type]), [['Ideas/Garden Films', 'idea'], ['Tasks', 'task'], ['Inbox', 'idea']]);
  assert.equal(v.parseCategories('no table').at(-1).hub, 'Inbox');
});
test('titles are safe, unique and readable', () => {
  assert.equal(v.cleanTitle('a/b: [c] #d | ^e'), 'a b c d e');
  assert.equal(v.suggestTitle('make a video about the meaning of seva in daily life and work. more'), 'Make a Video About the Meaning of Seva');
  assert.equal(v.uniqueTitle('Night Calm', ['x/night calm.md', 'x/Night Calm 2.md']), 'Night Calm 3');
  assert.equal(v.suggestTitle('ਸਿਮਰਨ ਬਾਰੇ ਵੀਡੀਓ। ਹੋਰ'), 'ਸਿਮਰਨ ਬਾਰੇ ਵੀਡੀਓ');
});
test('a new note follows the vault template and reads back', () => {
  const t = v.buildNote({ title: 'T', text: 'First line.\n\nSecond', category: cat[0], created: '2026-12-26', due: '' });
  assert.equal(t, '---\ntype: idea\ncategory: Garden Films\nstatus: new\ncreated: 2026-12-26\ntags: []\n---\n# T\n\nFirst line.\n\n## Idea\nFirst line.\n\nSecond\n\n## Original words\n> First line.\n>\n> Second\n\n## Connections\n- [[Garden Films]] — hub\n');
  assert.equal(v.parseNote('Ideas/Garden Films/T.md', t).summary, 'First line.');
});
test('hub and index lines land in the right section', () => {
  assert.equal(v.insertUnder('## A\n- 1\n\n## B\n\n## C\n', 'A', '- 2'), '## A\n- 1\n- 2\n\n## B\n\n## C\n');
  assert.equal(v.insertUnder('## A\n- 1\n\n## B\n\n## C\n', 'B', '- 2'), '## A\n- 1\n\n## B\n- 2\n\n## C\n');
  assert.equal(v.insertUnder('## Notes\n_x_\n', 'Notes', '- 2'), '## Notes\n_x_\n- 2\n');
});
test('note text can never become live HTML', () => {
  const h = v.renderMarkdown('<img src=x onerror=alert(1)>\n[[a" onclick="x]]\n**<b>**\n> <script>\n- [x] <i>');
  assert.doesNotMatch(h, /<(img|script|i|b)[ >]/); assert.doesNotMatch(h, /" onclick="/);
});
