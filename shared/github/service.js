// Bir kasanın GitHub bağlantısı: kurulum, durum, tek kilitli eşitleme. Motorun (engine.js) çevresi; masaüstünde ana
// süreç, telefonda WebView çalıştırır. Erişim anahtarı yalnız `tokens`e verilir; durum ve sonuçlarda hiç geçmez.
import { L } from '../i18n.js';
import { GitHubClient, parseRepo, SyncError, tokenProblem } from './client.js';
import { SyncEngine } from './engine.js';
import { describeSync } from './messages.js';

/**
 * @typedef {object} ServiceOptions
 * @property {import('./engine.js').EngineOptions['fs']} fs
 * @property {import('./client.js').Transport} transport
 * @property {{ load(): Promise<any>, save(data: any): Promise<void>, clear(): Promise<void> }} store  kasanın dışında, bölünmeden yazan depo
 * @property {{ available(): Promise<boolean>, has(): Promise<boolean>, set(token: string): Promise<void>, clear(): Promise<void> }} tokens
 * @property {() => Promise<boolean>} [otherMethod] kasa şu anda git ile mi eşitleniyor
 * @property {(state: { busy: boolean, progress: object | null }) => void} [onState]
 * @property {import('./engine.js').EngineOptions['flush']} [flush]
 * @property {import('./engine.js').EngineOptions['merged']} [merged]
 * @property {import('./engine.js').EngineOptions['history']} [history]
 * @property {number} [maxSize]
 * @property {() => number} [now]
 * @property {(ms: number) => Promise<void>} [sleep]
 */
export class GitHubSync {
  #busy = false;
  #progress = null;
  #data = null;

  /** @param {ServiceOptions} opts */
  constructor(opts) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  async #load() {
    return (this.#data ??= (await this.opts.store.load()) ?? { config: null, engine: null, last: null, lastSync: null, tokenExpires: null });
  }

  #save() {
    return this.opts.store.save(this.#data);
  }

  #state(busy, progress = null) {
    this.#busy = busy;
    this.#progress = progress;
    this.opts.onState?.({ busy, progress });
  }

  get busy() {
    return this.#busy;
  }

  /** Bağlı mı (kurulmuş mu)? Git yöntemi buna bakıp kendini kapatır. */
  async connected() {
    return !!(await this.#load()).config;
  }

  #engine(data, client = null) {
    const { owner, repo, branch } = data.config;
    const { transport, fs, flush, merged, history, maxSize, sleep } = this.opts;
    return new SyncEngine({
      fs, flush, merged, history, maxSize, sleep, branch, now: this.now,
      client: client ?? new GitHubClient({ transport, owner, repo, now: this.now }),
      load: async () => data.engine,
      save: async (state) => ((data.engine = state), this.#save()),
      progress: (p) => this.#state(true, p),
    });
  }

  /** Kasa açılırken: yarıda kesilmiş yazma varsa ağ beklemeden tamamlanır. */
  async recover() {
    const data = await this.#load();
    if (data.config && !this.#busy) await this.#engine(data).recover();
  }

  #result(r) {
    const res = { pulled: 0, files: [], pushed: 0, conflicts: [], skipped: [], confirm: null, retryAt: null, detail: '', at: new Date(this.now()).toISOString(), ...r };
    res.ok = ['synced', 'up-to-date', 'connected', 'disconnected'].includes(res.outcome);
    res.message = res.message ?? describeSync(res);
    return res;
  }

  #failure(err) {
    const known = err instanceof SyncError;
    const p = err?.partial;
    return this.#result({
      outcome: known ? err.kind : typeof err?.code === 'string' ? 'local' : 'error',
      detail: known ? err.detail : String(err?.message ?? err),
      retryAt: known ? err.retryAt : null,
      ...(p && { pulled: p.pulled.length, files: p.pulled, pushed: p.pushed, conflicts: p.conflicts, skipped: p.skipped }),
    });
  }

  async #locked(run) {
    if (this.#busy) return this.#result({ outcome: 'busy' });
    this.#state(true);
    try {
      return await run();
    } catch (err) {
      return this.#failure(err);
    } finally {
      this.#state(false);
    }
  }

  async status() {
    const data = await this.#load();
    const last = data.last && { ...data.last };
    // İleti saklanan sayılardan geçerli dilde yeniden kurulur.
    if (last) last.message = describeSync(last);
    const recent = [];
    for (const c of data.recent ?? []) if (await this.opts.fs.exists(c.copy).catch(() => true)) recent.push(c);
    return {
      connected: !!data.config,
      repo: data.config ? `${data.config.owner}/${data.config.repo}` : null,
      hasToken: await this.opts.tokens.has(),
      tokenExpires: data.tokenExpires,
      busy: this.#busy,
      progress: this.#progress,
      lastSync: data.lastSync,
      last,
      recent,
    };
  }

  /** Anahtarın görebildiği özel depolar; anahtar henüz saklanmaz. */
  async repos(token) {
    const clean = String(token ?? '').replace(/\s+/g, '');
    const problem = clean ? tokenProblem(clean) : null;
    if (problem) return { repos: [], error: problem };
    try {
      return { repos: await new GitHubClient({ transport: this.opts.transport, ...(clean && { token: clean }), now: this.now }).privateRepos(), error: null };
    } catch (err) {
      return { repos: [], error: this.#failure(err).message };
    }
  }

  /**
   * Anahtarı ve depoyu doğrular, sonra saklar. Dosyalara dokunmaz (ilk eşitleme ayrıca çağrılır).
   * @param {{ token?: string, repo: string }} input token boşsa kayıtlı anahtar kullanılır
   */
  connect({ token = '', repo }) {
    return this.#locked(async () => {
      const invalid = (message) => this.#result({ outcome: 'invalid', message });
      const clean = String(token ?? '').replace(/\s+/g, '');
      const target = parseRepo(repo);
      if (!target) return invalid(L('Depoyu “kullanıcı/depo” biçiminde yaz (ör. ayse/notlarim).'));
      if (clean || !(await this.opts.tokens.has())) {
        const problem = tokenProblem(clean);
        if (problem) return invalid(problem);
      }
      if (await this.opts.otherMethod?.()) return this.#result({ outcome: 'other-method' });
      if (!(await this.opts.tokens.available())) return this.#result({ outcome: 'no-storage' });

      const client = new GitHubClient({ transport: this.opts.transport, ...target, ...(clean && { token: clean }), now: this.now });
      const info = await client.repo();
      if (info.private !== true) return this.#result({ outcome: 'public' });
      if (info.archived) return this.#result({ outcome: 'archived' });
      const branch = String(info.default_branch || 'main');
      // Yazma izni, dala girmeyen küçük bir nesneyle denenir (boş depoda nesne oluşturulamaz; orada ilk eşitleme gösterir).
      if (await client.head(branch)) await client.createBlob(new TextEncoder().encode('defter'));

      if (clean) await this.opts.tokens.set(clean);
      const data = await this.#load();
      const same = data.config && data.engine?.repoId === info.id && data.config.branch === branch;
      const [owner, name] = String(info.full_name ?? `${target.owner}/${target.repo}`).split('/');
      this.#data = { config: { owner, repo: name, branch }, engine: same ? data.engine : null, last: null, lastSync: same ? data.lastSync : null, recent: same ? data.recent : [], tokenExpires: client.tokenExpires };
      await this.#save();
      return this.#result({ outcome: 'connected' });
    });
  }

  /** Bağlantıyı ve anahtarı bu cihazdan siler; dosyalara dokunmaz. */
  disconnect() {
    return this.#locked(async () => {
      await this.opts.tokens.clear();
      await this.opts.store.clear();
      this.#data = null;
      return this.#result({ outcome: 'disconnected' });
    });
  }

  /** @param {{ confirm?: { key: string, choice: 'delete' | 'restore' } | null }} [opts] */
  async sync({ confirm = null } = {}) {
    if (!(await this.connected())) return this.#result({ outcome: 'not-connected' });
    const result = await this.#locked(async () => {
      const data = await this.#load();
      if (await this.opts.otherMethod?.()) return this.#result({ outcome: 'other-method' });
      const client = new GitHubClient({ transport: this.opts.transport, owner: data.config.owner, repo: data.config.repo, now: this.now });
      try {
        const r = await this.#engine(data, client).sync({ confirm });
        if (r.outcome !== 'confirm') data.lastSync = new Date(this.now()).toISOString();
        return this.#result({ ...r, pulled: r.pulled.length, files: r.pulled });
      } finally {
        data.tokenExpires = client.tokenExpires ?? data.tokenExpires;
      }
    });
    if (result.outcome !== 'busy' && this.#data?.config) {
      const { files: _files, ...last } = result;
      this.#data.last = last;
      // Sonraki sessiz eşitlemeler son çakışmaların listesini silmez (status, kopyası kaldırılanları ayıklar).
      if (result.conflicts.length) this.#data.recent = [...result.conflicts, ...(this.#data.recent ?? [])].slice(0, 50);
      await this.#save().catch(() => {});
    }
    return result;
  }
}
