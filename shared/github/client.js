// GitHub REST istemcisi: depo bilgisi ve git nesneleri (ağaç, blob, kayıt, dal). Ağa yalnız verilen `transport`
// ile çıkar; erişim anahtarını o ekler (masaüstünde ana süreç, Android'de yerel eklenti), burası görmez.
import { L } from '../i18n.js';

export const API_ORIGIN = 'https://api.github.com';
const VERSION = '2022-11-28';

/**
 * @typedef {{ method: string, path: string, headers: Record<string, string>, body?: string, token?: string }} Request  path: "/repos/…"
 * @typedef {{ status: number, headers: Record<string, string>, bytes: Uint8Array }} Response  başlık adları küçük harfli
 * @typedef {(req: Request) => Promise<Response>} Transport  sunucuya ulaşılamazsa hata fırlatır (yönlendirmede code: 'REDIRECT')
 */

/** Eşitlemeyi durduran, türü belli hata. kind: shared/github/messages.js. */
export class SyncError extends Error {
  /** @param {string} kind @param {{ detail?: string, retryAt?: number | null, status?: number }} [extra] */
  constructor(kind, { detail = '', retryAt = null, status = 0 } = {}) {
    super(detail || kind);
    this.name = 'SyncError';
    this.kind = kind;
    this.detail = detail;
    this.retryAt = retryAt;
    this.status = status;
  }
}

/**
 * fetch üzerinde taşıyıcı. Adres sabittir ve yönlendirme izlenmez: anahtar api.github.com'dan başka yere gitmez.
 * `base` yalnız sınama içindir (paketlenmiş uygulama vermez).
 * @param {{ fetch: typeof fetch, getToken: () => Promise<string | null>, base?: string, timeout?: number }} opts
 * @returns {Transport}
 */
export function fetchTransport({ fetch, getToken, base = API_ORIGIN, timeout = 120_000 }) {
  return async ({ method, path, headers, body, token }) => {
    const key = token ?? (await getToken());
    if (!key) throw new SyncError('no-token');
    if (!/^\/(repos|user)\//.test(path)) throw new Error('path');
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: { ...headers, Authorization: `Bearer ${key}` },
        body,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store', // GitHub yanıtları 60 sn önbelleğe aldırır; eski dal bilgisiyle eşitlenmesin.
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      const text = `${err?.message ?? err} ${err?.cause?.message ?? ''}`;
      throw Object.assign(new Error(text.trim()), { code: /redirect/i.test(text) ? 'REDIRECT' : 'NETWORK' });
    }
    return { status: res.status, headers: Object.fromEntries(res.headers), bytes: new Uint8Array(await res.arrayBuffer()) };
  };
}

/** Erişim anahtarını biçimce denetler; sorun varsa iletisini döndürür. Boşluk ve satır sonu ayıklanmış olmalıdır. */
export function tokenProblem(token) {
  if (!token) return L('Erişim anahtarını yapıştır.');
  if (/^gh[opsur]_/.test(token) || /^[0-9a-f]{40}$/.test(token)) return L('Bu, bütün depolarına erişen klasik bir anahtar. Yalnız tek depoya izin veren “fine-grained” bir anahtar oluştur (github_pat_ ile başlar).');
  if (!/^github_pat_[A-Za-z0-9_]{10,240}$/.test(token)) return L('Bu bir GitHub erişim anahtarına benzemiyor (github_pat_ ile başlamalı).');
  return null;
}

/** "sahip/depo" ya da yapıştırılmış GitHub adresi → { owner, repo }; geçersizse null. */
export function parseRepo(input) {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(input ?? '').trim());
  return m && !/^\.{1,2}$/.test(m[2]) ? { owner: m[1], repo: m[2] } : null;
}

const decode = (bytes) => new TextDecoder().decode(bytes);

export class GitHubClient {
  /** Yanıtlardan okunan, anahtarın son kullanma tarihi (ISO); bildirilmediyse null. */
  tokenExpires = null;

  /** @param {{ transport: Transport, owner?: string, repo?: string, token?: string, now?: () => number }} opts */
  constructor({ transport, owner = '', repo = '', token = undefined, now = Date.now }) {
    this.transport = transport;
    this.base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    this.token = token;
    this.now = now;
  }

  async #send(method, path, { body, accept = 'application/vnd.github+json' } = {}) {
    let res;
    try {
      res = await this.transport({
        method,
        path,
        headers: { Accept: accept, 'X-GitHub-Api-Version': VERSION, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        ...(this.token !== undefined && { token: this.token }),
      });
    } catch (err) {
      if (err instanceof SyncError) throw err;
      if (err?.code === 'NO_TOKEN') throw new SyncError('no-token');
      throw new SyncError(err?.code === 'REDIRECT' ? 'renamed' : 'offline', { detail: String(err?.message ?? err) });
    }
    const expires = res.headers['github-authentication-token-expiration'];
    if (expires) {
      const at = Date.parse(expires.replace(/ UTC$/, 'Z').replace(/^(\S+) (\S+?)( ?[+-]\d{4})?(Z?)$/, (_m, d, t, zone, z) => `${d}T${t}${zone ? zone.trim() : z || 'Z'}`));
      if (!Number.isNaN(at)) this.tokenExpires = new Date(at).toISOString();
    }
    if (res.status >= 200 && res.status < 300) return res.bytes;
    throw this.#error(res);
  }

  #error({ status, headers, bytes }) {
    let message = '';
    try {
      message = String(JSON.parse(decode(bytes)).message ?? '');
    } catch {
      // Gövde JSON değil.
    }
    const detail = `HTTP ${status}${message ? ': ' + message.slice(0, 300) : ''}`;
    const fail = (kind, retryAt = null) => new SyncError(kind, { detail, retryAt, status });
    if (status >= 300 && status < 400) return fail('renamed');
    if (status === 401) return fail('auth');
    if (status === 429 || (status === 403 && (headers['retry-after'] || headers['x-ratelimit-remaining'] === '0' || /rate limit|abuse/i.test(message)))) {
      const after = Number(headers['retry-after']);
      const reset = Number(headers['x-ratelimit-reset']);
      return fail('rate', after > 0 ? this.now() + after * 1000 : headers['x-ratelimit-remaining'] === '0' && reset > 0 ? reset * 1000 : this.now() + 60_000);
    }
    if (status === 403) return fail('forbidden');
    if (status === 404) return fail('not-found');
    if (status === 409) return fail('empty');
    if (status === 422) return fail('rejected');
    if (status === 408 || status >= 500) return fail('server');
    return fail('error');
  }

  async #json(method, path, opts) {
    const bytes = await this.#send(method, path, opts);
    try {
      return JSON.parse(decode(bytes));
    } catch {
      throw new SyncError('server', { detail: 'JSON' }); // Araya giren ağ (ör. otel girişi sayfası) ya da yarım yanıt.
    }
  }

  repo() {
    return this.#json('GET', this.base);
  }

  /** Anahtarın görebildiği özel depolar ("sahip/ad"), en son değişen başta. */
  async privateRepos() {
    const list = await this.#json('GET', '/user/repos?per_page=100&sort=pushed&visibility=private');
    return (Array.isArray(list) ? list : []).filter((r) => r.private === true && !r.archived).map((r) => String(r.full_name));
  }

  /** Dalın son kaydı; depo boşsa null. */
  async head(branch) {
    try {
      const ref = await this.#json('GET', `${this.base}/git/ref/heads/${encodeRef(branch)}`);
      if (ref?.object?.type !== 'commit') throw new SyncError('server', { detail: 'ref' });
      return ref.object.sha;
    } catch (err) {
      if (err.kind === 'empty') return null;
      if (err.kind === 'not-found') throw new SyncError('no-branch', { detail: err.detail, status: 404 });
      throw err;
    }
  }

  async commitTree(sha) {
    return (await this.#json('GET', `${this.base}/git/commits/${sha}`)).tree.sha;
  }

  /**
   * Ağacın bütün dosyaları: [{ path, mode, type, sha, size }]. GitHub çok büyük ağaçları keserek döndürür; eksik liste
   * "silinmiş" sanılmasın diye o durumda klasörler tek tek okunur.
   */
  async tree(sha) {
    const whole = await this.#json('GET', `${this.base}/git/trees/${sha}?recursive=1`);
    if (!Array.isArray(whole.tree)) throw new SyncError('server', { detail: 'tree' });
    if (!whole.truncated) return whole.tree.filter((e) => e.type !== 'tree');
    const out = [];
    const dirs = [['', sha]];
    while (dirs.length) {
      const [prefix, id] = dirs.pop();
      const part = await this.#json('GET', `${this.base}/git/trees/${id}`);
      if (part.truncated || !Array.isArray(part.tree)) throw new SyncError('error', { detail: 'tree truncated' });
      for (const e of part.tree) {
        if (e.type === 'tree') dirs.push([prefix + e.path + '/', e.sha]);
        else out.push({ ...e, path: prefix + e.path });
      }
    }
    return out;
  }

  blob(sha) {
    return this.#send('GET', `${this.base}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' });
  }

  async createBlob(bytes) {
    return (await this.#json('POST', `${this.base}/git/blobs`, { body: { content: toBase64(bytes), encoding: 'base64' } })).sha;
  }

  async createTree(baseTree, entries) {
    return (await this.#json('POST', `${this.base}/git/trees`, { body: { base_tree: baseTree, tree: entries } })).sha;
  }

  async createCommit(message, tree, parent) {
    return (await this.#json('POST', `${this.base}/git/commits`, { body: { message, tree, parents: [parent] } })).sha;
  }

  /** Dalı ileri alır (zorlamadan). Dal bu arada ilerlediyse 'moved' hatası verir. */
  async updateHead(branch, sha) {
    try {
      await this.#send('PATCH', `${this.base}/git/refs/heads/${encodeRef(branch)}`, { body: { sha, force: false } });
    } catch (err) {
      if (err.status === 422 && !/protected|rule/i.test(err.detail)) throw new SyncError('moved', { detail: err.detail, status: 422 });
      if (err.status === 422) throw new SyncError('protected', { detail: err.detail, status: 422 });
      throw err;
    }
  }

  /** Boş depoda git nesneleri oluşturulamaz (409); ilk kayıt içerik uç noktasıyla yapılır. */
  async putFirstFile(path, bytes, message) {
    await this.#send('PUT', `${this.base}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, { body: { message, content: toBase64(bytes) } });
  }

  /** `from`dan geriye doğru kayıt kimlikleri (sayfa sayfa). */
  async commits(from, page) {
    const list = await this.#json('GET', `${this.base}/commits?sha=${encodeURIComponent(from)}&per_page=100&page=${page}`);
    return (Array.isArray(list) ? list : []).map((c) => c.sha);
  }
}

const encodeRef = (branch) => branch.split('/').map(encodeURIComponent).join('/');

export function toBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}
