// Refuses to let anything unsafe go online. It uploads nothing.
// Usage: node scripts/publish-check.mjs [folder]   (the folder about to be published; this app by default)
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';

export const FILES = ['.gitignore', 'README.md', 'app.css', 'app.js', 'github.js', 'icons/icon-180.png', 'icons/icon-512.png', 'icons/icon.svg', 'index.html', 'lock.js', 'manifest.webmanifest',
  'scripts/publish-check.mjs', 'sw.js', 'test/lock.test.mjs', 'test/publish-check.test.mjs', 'test/server.mjs', 'test/vault.test.mjs', 'vault.js'];
const RUNS = ['app.js', 'github.js', 'index.html', 'lock.js', 'sw.js', 'vault.js', 'app.css', 'manifest.webmanifest', 'icons/icon.svg']; // what a phone loads
const SITES = ['api.github.com', 'www.w3.org'];
const SECRETS = {
  'a GitHub key': /\b(gh[pousr]_|github_pat_)\w{10,}/, 'a Claude key': /\bsk-ant-[\w-]{8,}/,
  'another key': /\b(AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|xox[abpr]-[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY/,
  'an email address': /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[A-Za-z]{2,}/, 'a folder name from this Mac': /\/Users\/\w|\/Volumes\/\w|file:\/\/\//,
  'a private address': /[\w-]+\.ts\.net\b|\b(192\.168|10\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b/,
};
const POLICY = { 'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'connect-src': "'self' https://api.github.com", 'base-uri': "'none'", 'form-action': "'none'" };

const walk = (dir, base = '') => readdirSync(join(dir, base), { withFileTypes: true }).flatMap(f => {
  const name = base ? `${base}/${f.name}` : f.name;
  if (f.name === '.git' || f.name === '.DS_Store' || f.name.startsWith('._')) return []; // .gitignore keeps the last two out
  return f.isDirectory() ? walk(dir, name) : [name];
});

export function problems(dir) {
  const bad = [], found = walk(dir);
  for (const f of FILES) if (!found.includes(f)) bad.push(`${f}: missing`);
  for (const f of found) {
    if (!FILES.includes(f)) { bad.push(`${f}: not on the list of files that may go online`); continue; }
    if (lstatSync(join(dir, f)).isSymbolicLink()) { bad.push(`${f}: only a link to another file`); continue; }
    const raw = readFileSync(join(dir, f));
    if (f.endsWith('.png')) { if (/tEXt|iTXt|zTXt|eXIf/.test(raw.toString('latin1'))) bad.push(`${f}: has details hidden in the picture`); continue; }
    const text = raw.toString('utf8');
    for (const [what, pattern] of Object.entries(SECRETS)) if (pattern.test(text)) bad.push(`${f}: has ${what}`);
    if (!RUNS.includes(f)) continue;
    for (const [, site] of text.matchAll(/(?:https?|wss?):\/\/([^/\s"'`<>);]+)/g)) if (!SITES.includes(site.toLowerCase())) bad.push(`${f}: names another website, ${site}`);
    if (/\beval\s*\(|new Function|document\.write|importScripts/.test(text)) bad.push(`${f}: can run text as a program`);
  }
  if (found.includes('index.html')) {
    const html = readFileSync(join(dir, 'index.html'), 'utf8'), rules = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
    const policy = Object.fromEntries(rules.split(';').map(r => r.trim().split(/ (.*)/s).slice(0, 2)));
    for (const [k, v] of Object.entries(POLICY)) if (policy[k] !== v) bad.push(`index.html: the safety rule ${k} is not ${v}`);
    if (/<script(?![^>]*\bsrc=)|\son\w+=|javascript:/.test(html)) bad.push('index.html: has a program written inside the page');
  }
  if (existsSync(join(dir, '.git'))) { // the address on a commit is public too
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    const next = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].map(x => { try { return git('var', x).match(/<(.*)>/)[1]; } catch { return ''; } });
    let made = []; try { made = git('log', '--format=%ae%n%ce', 'HEAD', '--not', '--remotes').split('\n').filter(Boolean); } catch { /* no commits yet */ }
    if ([...next, ...made].some(e => !/@users\.noreply\.github\.com$/.test(e))) bad.push('git: commits here would show a real email address. Set user.email to your GitHub noreply address');
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bad = problems(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  console.log(bad.length ? 'NOT SAFE TO PUBLISH\n  ' + bad.join('\n  ') : `Safe to publish: ${FILES.length} files checked`);
  process.exit(bad.length ? 1 : 0);
}
