// Bellekte GitHub: eşitleme motorunun kullandığı REST uç noktalarının gerçeğe yakın taklidi. Nesneler git'teki gibi
// özetlenir; ağaçlar iç içedir; dal yalnız ileri sarılabilir; boş depo 409, bilinmeyen nesne 404/422 döndürür.
import crypto from 'node:crypto';

const sha1 = (type, body) => crypto.createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest('hex');
const json = (status, value, headers = {}) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: Buffer.from(JSON.stringify(value)) });
const fail = (status, message, headers) => json(status, { message, documentation_url: 'https://docs.github.com/rest' }, headers);

export class FakeGitHub {
  /** "sahip/ad" → depo */
  repos = new Map();
  /** anahtar → { repos: [...], write } */
  tokens = new Map();
  /** Her istek: { method, path, auth } */
  log = [];
  /** İstekten önce çağrılır; yanıt döndürürse o verilir, hata fırlatırsa ağ hatası olur. */
  before = null;
  /** İstek işlendikten sonra, yanıt verilmeden: hata fırlatırsa yanıt yolda kaybolmuş olur. */
  after = null;
  truncateAt = Infinity;
  #ids = 1000;

  addRepo(name, { private: priv = true, files = null } = {}) {
    const repo = { id: ++this.#ids, name, private: priv, archived: false, branch: 'main', refs: new Map(), objects: new Map() };
    this.repos.set(name.toLowerCase(), repo);
    if (files) this.commit(name, files);
    return repo;
  }

  addToken(token, repos, { write = true, expires = '' } = {}) {
    this.tokens.set(token, { repos: repos.map((r) => r.toLowerCase()), write, expires });
  }

  // ---------- Nesneler ----------

  #put(repo, type, body, value) {
    const sha = sha1(type, body);
    repo.objects.set(sha, { type, body, value });
    return sha;
  }
  blob(repo, bytes) {
    return this.#put(repo, 'blob', Buffer.from(bytes));
  }
  /** Düz liste [{path, mode, sha, type}] → iç içe ağaç nesneleri. */
  #writeTree(repo, entries) {
    const top = new Map();
    for (const e of entries) {
      const at = e.path.indexOf('/');
      if (at < 0) top.set(e.path, { mode: e.mode, type: e.type, sha: e.sha });
      else {
        const dir = e.path.slice(0, at);
        if (!top.get(dir)?.children) top.set(dir, { children: [] });
        top.get(dir).children.push({ ...e, path: e.path.slice(at + 1) });
      }
    }
    const list = [...top].map(([name, e]) => (e.children ? { name, mode: '040000', type: 'tree', sha: this.#writeTree(repo, e.children) } : { name, ...e }));
    const sortKey = (e) => Buffer.from(e.type === 'tree' ? e.name + '/' : e.name);
    list.sort((a, b) => Buffer.compare(sortKey(a), sortKey(b)));
    const body = Buffer.concat(list.map((e) => Buffer.concat([Buffer.from(`${e.mode.replace(/^0/, '')} ${e.name}\0`), Buffer.from(e.sha, 'hex')])));
    return this.#put(repo, 'tree', body, list);
  }
  #flat(repo, sha, prefix = '', trees = false) {
    const out = [];
    for (const e of repo.objects.get(sha).value) {
      const path = prefix + e.name;
      if (e.type === 'tree') {
        if (trees) out.push({ path, mode: e.mode, type: 'tree', sha: e.sha });
        out.push(...this.#flat(repo, e.sha, path + '/', trees));
      } else out.push({ path, mode: e.mode, type: e.type, sha: e.sha, ...(e.type === 'blob' && { size: repo.objects.get(e.sha)?.body.length ?? 0 }) });
    }
    return out;
  }
  #commit(repo, message, tree, parents) {
    const value = { message, tree, parents, n: repo.objects.size };
    return this.#put(repo, 'commit', Buffer.from(JSON.stringify(value)), value);
  }
  #ancestor(repo, old, sha) {
    const todo = [sha];
    const seen = new Set();
    while (todo.length) {
      const c = todo.shift();
      if (c === old) return true;
      if (seen.has(c)) continue;
      seen.add(c);
      todo.push(...repo.objects.get(c).value.parents);
    }
    return false;
  }

  // ---------- Sınamanın kullandığı kısayollar ----------

  repo(name) {
    return this.repos.get(name.toLowerCase());
  }
  head(name) {
    const r = this.repo(name);
    return r.refs.get(r.branch) ?? null;
  }
  history(name) {
    const r = this.repo(name);
    const out = [];
    for (let c = this.head(name); c; c = r.objects.get(c).value.parents[0]) out.push(c);
    return out;
  }
  /** Son kayıttaki dosyalar: yol → Buffer. */
  files(name, commit = this.head(name)) {
    const r = this.repo(name);
    if (!commit) return {};
    return Object.fromEntries(this.#flat(r, r.objects.get(commit).value.tree).map((e) => [e.path, r.objects.get(e.sha)?.body ?? null]));
  }
  text(name, path) {
    return this.files(name)[path]?.toString('utf8') ?? null;
  }
  /** Başka bir cihazın gönderimi. changes: yol → metin/bayt, null siler, { sha, mode, type } ham girdi. */
  commit(name, changes, message = 'başka cihaz') {
    const r = this.repo(name);
    const head = this.head(name);
    const map = new Map(head ? this.#flat(r, r.objects.get(head).value.tree).map((e) => [e.path, e]) : []);
    for (const [path, v] of Object.entries(changes)) {
      if (v == null) map.delete(path);
      else if (typeof v === 'object' && !(v instanceof Uint8Array)) map.set(path, { path, mode: v.mode, type: v.type ?? 'blob', sha: v.sha ?? this.blob(r, v.content ?? '') });
      else map.set(path, { path, mode: '100644', type: 'blob', sha: this.blob(r, typeof v === 'string' ? Buffer.from(v) : v) });
    }
    const sha = this.#commit(r, message, this.#writeTree(r, [...map.values()]), head ? [head] : []);
    r.refs.set(r.branch, sha);
    return sha;
  }

  // ---------- HTTP ----------

  /** @returns {Promise<{status: number, headers: object, body: Buffer}>} */
  async handle({ method, path, headers = {}, body = '' }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    this.log.push({ method, path, auth: h.authorization ?? null });
    const early = await this.before?.({ method, path, body });
    if (early) return early;
    const res = this.#route(method, path, h, body);
    const token = this.tokens.get((h.authorization ?? '').replace(/^Bearer /, ''));
    if (token?.expires) res.headers['github-authentication-token-expiration'] = token.expires;
    await this.after?.({ method, path, body, res });
    return res;
  }

  #route(method, path, h, body) {
    const token = this.tokens.get((h.authorization ?? '').replace(/^Bearer /, ''));
    if (!token) return fail(401, 'Bad credentials');
    const url = new URL('http://x' + path);
    if (url.pathname === '/user/repos') return json(200, token.repos.map((n) => this.repo(n)).filter((r) => r && (url.searchParams.get('visibility') !== 'private' || r.private)).map((r) => this.#info(r)));
    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!m) return fail(404, 'Not Found');
    const repo = this.repos.get(decodeURIComponent(`${m[1]}/${m[2]}`).toLowerCase());
    // Anahtarın izinli olmadığı gizli depo "yok" görünür; herkese açık depo her anahtarla okunur.
    const allowed = repo && token.repos.includes(repo.name.toLowerCase());
    if (!repo || (!allowed && repo.private)) return fail(404, 'Not Found');
    const rest = m[3] ?? '';
    if (method !== 'GET' && (!allowed || !token.write)) return fail(403, 'Resource not accessible by personal access token');
    if (method === 'GET' && !rest) return json(200, this.#info(repo));
    const data = body ? JSON.parse(body) : {};
    if (method === 'PUT' && rest.startsWith('/contents/')) {
      const file = decodeURIComponent(rest.slice(10));
      if (typeof data.message !== 'string' || typeof data.content !== 'string') return fail(422, 'Invalid request.');
      if (this.files(repo.name)[file] && !data.sha) return fail(422, `Invalid request.\n\n"sha" wasn't supplied.`);
      this.commit(repo.name, { [file]: Buffer.from(data.content, 'base64') }, data.message);
      return json(201, { content: {}, commit: { sha: this.head(repo.name) } });
    }
    if (!repo.refs.size) return fail(409, 'Git Repository is empty.');
    const obj = (sha, type) => {
      const o = repo.objects.get(sha);
      return o?.type === type ? o : null;
    };
    let x;
    if (method === 'GET' && (x = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) {
      const sha = repo.refs.get(decodeURIComponent(x[1]));
      return sha ? json(200, { ref: `refs/heads/${x[1]}`, object: { type: 'commit', sha } }) : fail(404, 'Not Found');
    }
    if (method === 'PATCH' && (x = /^\/git\/refs\/heads\/(.+)$/.exec(rest))) {
      const branch = decodeURIComponent(x[1]);
      if (!repo.refs.has(branch)) return fail(422, 'Reference does not exist');
      if (!obj(data.sha, 'commit')) return fail(422, 'Object does not exist');
      if (!data.force && !this.#ancestor(repo, repo.refs.get(branch), data.sha)) return fail(422, 'Update is not a fast forward');
      repo.refs.set(branch, data.sha);
      return json(200, { ref: `refs/heads/${branch}`, object: { type: 'commit', sha: data.sha } });
    }
    if (method === 'GET' && (x = /^\/git\/commits\/(\w+)$/.exec(rest))) {
      const c = obj(x[1], 'commit');
      return c ? json(200, { sha: x[1], tree: { sha: c.value.tree }, parents: c.value.parents.map((sha) => ({ sha })) }) : fail(404, 'Not Found');
    }
    if (method === 'POST' && rest === '/git/commits') {
      if (!obj(data.tree, 'tree')) return fail(422, 'Tree SHA does not exist');
      if (!data.parents.every((p) => obj(p, 'commit'))) return fail(422, 'Parent SHA does not exist or is not a commit object');
      return json(201, { sha: this.#commit(repo, data.message, data.tree, data.parents) });
    }
    if (method === 'GET' && rest === '/commits') {
      const per = Number(url.searchParams.get('per_page') ?? 30);
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = [];
      for (let c = url.searchParams.get('sha'); c; c = repo.objects.get(c).value.parents[0]) all.push({ sha: c });
      return json(200, all.slice((page - 1) * per, page * per));
    }
    if (method === 'GET' && (x = /^\/git\/trees\/(\w+)$/.exec(rest))) {
      const t = obj(x[1], 'tree');
      if (!t) return fail(404, 'Not Found');
      if (!url.searchParams.get('recursive')) return json(200, { sha: x[1], truncated: false, tree: t.value.map((e) => ({ path: e.name, mode: e.mode, type: e.type, sha: e.sha, ...(e.type === 'blob' && { size: repo.objects.get(e.sha)?.body.length }) })) });
      const flat = this.#flat(repo, x[1], '', true);
      return json(200, { sha: x[1], tree: flat.slice(0, this.truncateAt), truncated: flat.length > this.truncateAt });
    }
    if (method === 'POST' && rest === '/git/trees') {
      if (!Array.isArray(data.tree) || !data.tree.length) return fail(422, 'Invalid tree info');
      const map = new Map();
      if (data.base_tree) {
        if (!obj(data.base_tree, 'tree')) return fail(422, 'base_tree is not a valid tree oid');
        for (const e of this.#flat(repo, data.base_tree)) map.set(e.path, e);
      }
      for (const e of data.tree) {
        if (typeof e.path !== 'string' || !e.path || e.path.startsWith('/') || e.path.split('/').some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) return fail(422, 'tree.path contains a malformed path component');
        if (!['100644', '100755', '120000', '160000', '040000'].includes(e.mode)) return fail(422, 'tree.mode is invalid');
        if (e.sha === null) {
          if (!map.delete(e.path)) return fail(422, 'GitRPC::BadObjectState');
          continue;
        }
        const sha = e.content !== undefined ? this.blob(repo, Buffer.from(e.content)) : e.sha;
        if (!obj(sha, 'blob')) return fail(422, `tree.sha ${sha} is not a valid blob`);
        for (const p of [...map.keys()]) if (p.startsWith(e.path + '/') || e.path.startsWith(p + '/')) map.delete(p);
        map.set(e.path, { path: e.path, mode: e.mode, type: 'blob', sha });
      }
      if (!map.size) return fail(422, 'Invalid tree info');
      return json(201, { sha: this.#writeTree(repo, [...map.values()]) });
    }
    if (method === 'GET' && (x = /^\/git\/blobs\/(\w+)$/.exec(rest))) {
      const b = obj(x[1], 'blob');
      if (!b) return fail(404, 'Not Found');
      if (/\.raw/.test(h.accept ?? '')) return { status: 200, headers: { 'content-type': 'application/vnd.github.raw+json; charset=utf-8' }, body: b.body };
      return json(200, { sha: x[1], encoding: 'base64', content: b.body.toString('base64'), size: b.body.length });
    }
    if (method === 'POST' && rest === '/git/blobs') {
      if (typeof data.content !== 'string') return fail(422, 'Invalid request.');
      return json(201, { sha: this.blob(repo, Buffer.from(data.content, data.encoding === 'base64' ? 'base64' : 'utf8')) });
    }
    return fail(404, 'Not Found');
  }

  #info(repo) {
    return { id: repo.id, name: repo.name.split('/')[1], full_name: repo.name, private: repo.private, archived: repo.archived, default_branch: repo.branch, size: repo.refs.size ? 1 : 0 };
  }

  /** fetch yerine geçer. */
  fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.origin !== 'https://api.github.com') throw new Error('beklenmeyen adres: ' + u.origin);
    const res = await this.handle({ method: init.method ?? 'GET', path: u.pathname + u.search, headers: init.headers, body: init.body ?? '' });
    if (res.status >= 300 && res.status < 400 && init.redirect === 'error') throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers });
  };
}
