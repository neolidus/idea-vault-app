// Talks to the vault repository. One save is always one commit, so a note, its hub and the index never get out of step.
const API = 'https://api.github.com';

export class GitHubError extends Error { constructor(message, status) { super(message); this.status = status; } }

const decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));

export class Vault {
  constructor({ repo, token, branch }, cache = {}) { this.repo = repo; this.token = token; this.branch = branch; this.blobs = cache; }

  async api(path, { method = 'GET', body } = {}) {
    let r;
    try {
      r = await fetch(`${API}/repos/${this.repo}${path}`, {
        method, cache: 'no-store', signal: AbortSignal.timeout(20000), body: body && JSON.stringify(body),
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body && { 'Content-Type': 'application/json' }) },
      });
    } catch { throw new GitHubError('Can’t reach GitHub. Check your connection.', 0); }
    if (r.ok) return r.json();
    const detail = (await r.json().catch(() => ({}))).message || '';
    if (r.status === 401) throw new GitHubError('GitHub no longer accepts your key. It may have expired. Add a new one in Settings.', 401);
    if (r.status === 403 && /rate limit/i.test(detail)) throw new GitHubError('GitHub is limiting requests. Try again in a few minutes.', 429);
    if (r.status === 403) throw new GitHubError('Your key can read the vault but not save to it. Set Contents to “Read and write” on GitHub.', 403);
    if (r.status === 404) throw new GitHubError('Vault not found. Check its name and that your key has access to it.', 404);
    throw new GitHubError(`GitHub couldn’t do that (${r.status}). ${detail}`.trim(), r.status);
  }

  async defaultBranch() { return (await this.api('')).default_branch; }
  async head() { return (await this.api(`/git/ref/heads/${encodeURIComponent(this.branch)}`)).object.sha; }

  async snapshot(head) {
    const treeSha = (await this.api(`/git/commits/${head}`)).tree.sha;
    const files = (await this.api(`/git/trees/${treeSha}?recursive=1`)).tree.filter(f => f.type === 'blob');
    return { head, treeSha, files };
  }

  async read(sha) {
    if (this.blobs[sha] === undefined) this.blobs[sha] = decode((await this.api(`/git/blobs/${sha}`)).content);
    return this.blobs[sha];
  }

  // Reads every note, eight at a time. Files that haven't changed come from the cache.
  async load(head) {
    const snap = await this.snapshot(head);
    const wanted = snap.files.filter(f => f.path.endsWith('.md') && !f.path.startsWith('.'));
    const texts = {}; const queue = [...wanted];
    await Promise.all(Array.from({ length: 8 }, async () => { for (let f; (f = queue.shift());) texts[f.path] = await this.read(f.sha); }));
    const live = new Set(wanted.map(f => f.sha));
    for (const sha of Object.keys(this.blobs)) if (!live.has(sha)) delete this.blobs[sha];
    return { head, texts };
  }

  // `change` gets the newest files and returns {message, files}. If someone else saved first, it runs again on their version.
  async commit(change) {
    for (let attempt = 0; ; attempt++) {
      const snap = await this.snapshot(await this.head());
      const byPath = Object.fromEntries(snap.files.map(f => [f.path, f.sha]));
      const plan = await change({ paths: Object.keys(byPath), read: async p => byPath[p] === undefined ? null : this.read(byPath[p]) });
      if (!plan) return null;
      const tree = await this.api('/git/trees', { method: 'POST', body: { base_tree: snap.treeSha, tree: Object.entries(plan.files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } });
      const commit = await this.api('/git/commits', { method: 'POST', body: { message: plan.message, tree: tree.sha, parents: [snap.head] } });
      try {
        await this.api(`/git/refs/heads/${encodeURIComponent(this.branch)}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
        return plan;
      } catch (e) {
        if (![409, 422].includes(e.status) || attempt >= 3) throw e;
        await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
      }
    }
  }
}
