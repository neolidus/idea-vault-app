// Local preview: serves the app next to a pretend GitHub backed by a real temporary git repository.
// Usage: node test/server.mjs <vault-folder> [port]. The vault folder is copied, never changed.
import http from 'node:http'; import { execFileSync } from 'node:child_process';
import { mkdtempSync, cpSync, readFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, extname, normalize, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const app = join(dirname(fileURLToPath(import.meta.url)), '..'), port = +(process.argv[3] || 4173);
const repo = mkdtempSync(join(tmpdir(), 'vault-')); cpSync(process.argv[2], repo, { recursive: true });
rmSync(join(repo, '.git'), { recursive: true, force: true });
const env = { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@localhost', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@localhost' };
const git = (args, input) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: repo, env, input, maxBuffer: 1e8 });
const g = (...a) => git(a).toString().trim();
g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-qm', 'start'); console.log('repo', repo);
let raceOnce = false, offline = false;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer(async (q, s) => {
  const send = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=60' }); s.end(JSON.stringify(o)); };
  const url = new URL(q.url, 'http://x'); let body = ''; for await (const c of q) body += c; const b = body && JSON.parse(body);
  try {
    if (url.pathname === '/test/race') { raceOnce = true; return send(200, {}); }
    if (url.pathname === '/test/offline') { offline = url.searchParams.get('on') === '1'; return send(200, {}); }
    if (url.pathname.startsWith('/api/')) {
      if (offline) return q.socket.destroy();
      if (q.headers.authorization !== 'Bearer test-key') return send(401, { message: 'Bad credentials' });
      const m = url.pathname.match(/^\/api\/repos\/test\/vault(.*)$/); if (!m) return send(404, { message: 'Not Found' });
      const p = decodeURIComponent(m[1]); let x;
      if (p === '') return send(200, { default_branch: 'main' });
      if (p === '/git/ref/heads/main') return send(200, { object: { sha: g('rev-parse', 'main') } });
      if ((x = p.match(/^\/git\/commits\/(\w+)$/))) return send(200, { sha: x[1], tree: { sha: g('rev-parse', x[1] + '^{tree}') } });
      if ((x = p.match(/^\/git\/trees\/(\w+)$/))) return send(200, { truncated: false, tree: g('ls-tree', '-r', '-t', '-z', x[1]).split('\0').filter(Boolean).map(l => { const [a, path] = l.split('\t'), [mode, type, sha] = a.split(' '); return { path, mode, type, sha }; }) });
      if ((x = p.match(/^\/git\/blobs\/(\w+)$/))) return send(200, { encoding: 'base64', content: git(['cat-file', 'blob', x[1]]).toString('base64').replace(/(.{60})/g, '$1\n') });
      if (p === '/git/trees' && q.method === 'POST') {
        g('read-tree', b.base_tree); for (const f of b.tree) { const sha = git(['hash-object', '-w', '--stdin'], f.content).toString().trim(); g('update-index', '--add', '--cacheinfo', `${f.mode},${sha},${f.path}`); }
        return send(201, { sha: g('write-tree') });
      }
      if (p === '/git/commits' && q.method === 'POST') return send(201, { sha: g('commit-tree', b.tree, '-p', b.parents[0], '-m', b.message) });
      if (p === '/git/refs/heads/main' && q.method === 'PATCH') {
        if (raceOnce) { raceOnce = false; g('update-ref', 'refs/heads/main', g('commit-tree', g('rev-parse', 'main^{tree}'), '-p', 'main', '-m', 'someone else saved first')); }
        if (g('merge-base', 'main', b.sha) !== g('rev-parse', 'main')) return send(422, { message: 'Update is not a fast forward' });
        g('update-ref', 'refs/heads/main', b.sha); return send(200, { object: { sha: b.sha } });
      }
      return send(404, { message: 'Not Found' });
    }
    const f = normalize(url.pathname === '/' ? '/index.html' : url.pathname); let data = readFileSync(join(app, f));
    if (f === '/github.js') data = data.toString().replace('https://api.github.com', '/api');
    s.writeHead(200, { 'Content-Type': mime[extname(f)] || 'text/plain', 'Cache-Control': 'no-store' }); s.end(data);
  } catch (e) { if (e.code !== 'ENOENT') console.error(q.method, q.url, e.message); send(e.code === 'ENOENT' ? 404 : 500, { message: e.message }); }
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
