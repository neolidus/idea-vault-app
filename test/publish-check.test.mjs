// Plants pretend secrets in a throwaway copy of the app and makes sure every one is refused.
import test from 'node:test'; import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
import { FILES, problems } from '../scripts/publish-check.mjs';
const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const add = (f, t) => d => appendFileSync(join(d, f), t);
const swap = (f, a, b) => d => { const s = readFileSync(join(d, f), 'utf8'); assert.ok(s.includes(a)); writeFileSync(join(d, f), s.replace(a, b)); };
const commit = email => d => { const g = (...a) => execFileSync('git', a, { cwd: d }); g('init', '-q'); g('config', 'user.name', 'x'); g('config', 'user.email', email); g('add', '-A'); g('commit', '-qm', 'x', '--no-gpg-sign'); };
const at = '@'; // so this file does not trip the check itself
const refused = {
  'a GitHub key': add('app.js', '\n// github_' + 'pat_A1b2C3d4E5f6G7'), 'an old GitHub key': add('README.md', '\ngh' + 'p_A1b2C3d4E5f6G7'), 'a Claude key': add('vault.js', '\n// sk-' + 'ant-api03-abcdefgh'),
  'an email address': add('test/server.mjs', `\n// someone${at}example.com`), 'a Mac folder': add('README.md', '\n/Users' + '/someone/app'), 'a Tailscale address': add('sw.js', '\n// mac.tail1.' + 'ts.net'),
  'another website': add('app.js', '\nfetch("https://example.com/x")'), 'an extra file': d => writeFileSync(join(d, 'note.md'), 'an idea'), 'an extra folder': d => { mkdirSync(join(d, 'Ideas')); writeFileSync(join(d, 'Ideas/a.md'), 'x'); },
  'a linked file': d => { rmSync(join(d, 'vault.js')); symlinkSync('/etc/hosts', join(d, 'vault.js')); }, 'a missing file': d => rmSync(join(d, 'lock.js')),
  'looser rules': swap('index.html', "connect-src 'self'", "connect-src 'self' https:"), 'no rules': swap('index.html', 'Content-Security-Policy', 'X-Nothing'),
  'a program inside the page': swap('index.html', '</body>', '<script>1</script></body>'), 'a real commit email': commit(`someone${at}example.com`),
};
const run = spoil => { const d = mkdtempSync(join(tmpdir(), 'check-')); try { for (const f of FILES) cpSync(join(app, f), join(d, f)); spoil?.(d); return problems(d); } finally { rmSync(d, { recursive: true, force: true }); } };
test('accepts the app as it is', () => assert.deepEqual(run(), []));
test('accepts commits with a noreply address', () => assert.deepEqual(run(commit(`1+x${at}users.noreply.github.com`)), []));
for (const [name, spoil] of Object.entries(refused)) test('refuses ' + name, () => assert.notDeepEqual(run(spoil), []));
