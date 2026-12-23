// İçe aktarmanın çıktısı: yol tahsisi (benzersiz, güvenli adlar), bağlantı metni, sayım, sorun kaydı ve yazma.
// Önizlemede aynı dönüştürücüler `fs` olmadan çalışır; böylece gösterilen sayılar gerçek sonuçla aynıdır.
import { L } from '../i18n.js';
import { fold } from '../links.js';
import { extensionOf, isMediaPath } from '../media.js';
import { cleanFileName, cleanName, escapeTablePipes } from './util.js';

export const reportName = () => L('İçe aktarma raporu') + '.md';
const MAX_ITEMS = 300;

/** Çift tıklanınca kod çalıştırabilen türler: içerik korunur ama uzantı etkisizleştirilir. */
const EXECUTABLE = new Set(
  ('exe com bat cmd scr pif msi msp mst cpl dll sys ps1 ps1xml psm1 psd1 vb vbs vbe js jse mjs cjs ws wsf wsh wsc sct hta html htm xhtml xht mht mhtml shtml svgz chm hlp lnk url website ' +
    'reg inf ins isp jar jnlp class application appref-ms gadget msc xll xlam ade adp app command action workflow terminal pkg dmg mpkg scpt scptd applescript osax sh bash zsh csh ksh run bin elf deb rpm appimage desktop py pyw pyc pl rb php lua iso img vhd vhdx settingcontent-ms library-ms search-ms').split(' '),
);

export class Output {
  /**
   * @param {object} opts
   * @param {import('../core/fs.js').VaultFs | null} [opts.fs] null: önizleme (yazılmaz)
   * @param {string} [opts.stage] fs içinde, dosyaların yazılacağı geçici klasör
   * @param {string} [opts.target] kasada içeriğin sonunda duracağı klasör (bağlantı ve tablo sorguları için)
   * @param {Iterable<string>} [opts.existing] kasadaki notların/dosyaların adları (çakışan ada tam yolla bağlanılır)
   * @param {(p: { done: number, total: number, label: string }) => void} [opts.progress]
   */
  constructor({ fs = null, stage = '', target = '', existing = [], progress = () => {} } = {}) {
    this.fs = fs;
    this.stage = stage;
    this.target = target;
    this.existing = new Set([...existing].map((n) => fold(n)));
    this.onProgress = progress;
    this.taken = new Set([fold(reportName())]);
    /** fold(ad) -> kaç dosyada geçtiği (bağlantı kısa adla mı yazılacak). */
    this.names = new Map();
    this.dirs = new Map([['', '']]);
    this.dirKeys = new Set();
    this.made = new Set();
    this.stats = { notes: 0, attachments: 0, bytes: 0, tasks: 0 };
    this.tags = new Set();
    this.samples = [];
    /** tür -> { count, items } */
    this.issues = new Map();
    this.total = 0;
    this.lastTick = 0;
  }

  /** Kaynaktaki klasör yolunu temiz, benzersiz bir çıktı klasörüne eşler (aynı kaynak hep aynı klasöre gider). */
  dir(raw) {
    const key = Array.isArray(raw) ? raw.filter(Boolean).join('/') : String(raw);
    if (this.dirs.has(key)) return this.dirs.get(key);
    const at = key.lastIndexOf('/');
    const parent = at < 0 ? '' : this.dir(key.slice(0, at));
    const path = this.#unique(parent, cleanName(key.slice(at + 1), L('Klasör')), '', this.dirKeys);
    this.dirKeys.add(fold(path));
    this.dirs.set(key, path);
    return path;
  }

  #unique(dir, stem, ext, also = null) {
    for (let i = 1; ; i++) {
      const path = (dir ? dir + '/' : '') + stem + (i > 1 ? ` ${i}` : '') + ext;
      const key = fold(path);
      if (this.taken.has(key) || (ext === '' && this.dirKeys.has(key)) || also?.has(key)) continue;
      return path;
    }
  }

  /** dir: `dir()` ile alınmış klasör; name: ham ad. */
  placeNote(dir, name, fallback = L('Adsız')) {
    return this.#take(this.#unique(dir, cleanName(name, fallback), '.md'));
  }

  placeFile(dir, name, fallback = L('dosya')) {
    let clean = cleanFileName(name, fallback);
    if (EXECUTABLE.has(extensionOf(clean)) || /\.md$/i.test(clean)) {
      if (!/\.md$/i.test(clean)) this.warn('blocked', clean);
      clean += /\.md$/i.test(clean) ? '.txt' : '.engellendi';
    }
    const ext = /\.[^.]{1,14}$/.exec(clean)?.[0] ?? '';
    return this.#take(this.#unique(dir, clean.slice(0, clean.length - ext.length) || fallback, ext));
  }

  #take(path) {
    this.taken.add(fold(path));
    const key = fold(linkName(path));
    this.names.set(key, (this.names.get(key) ?? 0) + 1);
    return path;
  }

  /** Çıktıdaki bir yola gidecek bağlantı hedefi: ad kasada tekse yalnız ad, değilse kasa köküne göre tam yol. */
  targetOf(path) {
    const name = linkName(path);
    const key = fold(name);
    if (this.names.get(key) === 1 && !this.existing.has(key)) return name;
    const full = (this.target ? this.target + '/' : '') + path;
    return /\.md$/i.test(full) ? full.slice(0, -3) : full;
  }

  /** `[[hedef#çapa|metin]]`; embed: görsel/medya için `![[…]]` (gömülemeyen dosya düz bağlantı olur). */
  link(path, { text = '', anchor = '', embed = false, size = '' } = {}) {
    const target = this.targetOf(path);
    const frag = anchor.replace(/[[\]|]/g, ' ').trim();
    const inner = target + (frag ? '#' + frag : '');
    if (embed && (isMediaPath(path) || /\.md$/i.test(path))) return `![[${inner}${size ? '|' + size : ''}]]`;
    const label = text.replace(/\\([[\]|*_`#])/g, '$1').replace(/[[\]|\n]/g, ' ').replace(/\s+/g, ' ').trim() || (target.includes('/') ? linkName(path) : '');
    return label && label !== inner ? `[[${inner}|${label}]]` : `[[${inner}]]`;
  }

  warn(kind, item = '') {
    if (!this.issues.has(kind)) this.issues.set(kind, { count: 0, items: [] });
    const issue = this.issues.get(kind);
    issue.count++;
    if (item && issue.items.length < MAX_ITEMS && !issue.items.includes(item)) issue.items.push(String(item).slice(0, 300));
  }

  /** İlerlemeyi bildirir; uzun döngülerde arayüzün (mobil) soluklanmasına da izin verir. */
  async tick(done, total, label = '') {
    const now = Date.now();
    if (now - this.lastTick < 60 && done < total) return;
    this.lastTick = now;
    this.onProgress({ done, total, label });
    await new Promise((r) => setTimeout(r, 0));
  }

  async #ensure(path) {
    const at = path.lastIndexOf('/');
    const dir = this.stage + (at < 0 ? '' : '/' + path.slice(0, at));
    if (this.made.has(dir)) return;
    await this.fs.mkdir(dir);
    this.made.add(dir);
  }

  async note(path, content, { mtime = null, tags = [] } = {}) {
    this.stats.notes++;
    for (const t of tags) this.tags.add(fold(t));
    if (this.samples.length < 8) this.samples.push(path);
    if (!this.fs) return;
    const text = escapeTablePipes(content).replace(/\s*$/, '\n');
    await this.#ensure(path);
    const file = `${this.stage}/${path}`;
    await this.fs.writeText(file, text, { exclusive: true });
    if (mtime > 0) await this.fs.utimes?.(file, mtime).catch(() => {});
  }

  /** @param {Uint8Array | (() => Promise<Uint8Array>)} data */
  async file(path, data, { size = 0, mtime = null } = {}) {
    if (this.fs) {
      const bytes = typeof data === 'function' ? await data() : data;
      await this.#ensure(path);
      const file = `${this.stage}/${path}`;
      await this.fs.writeBytes(file, bytes, { exclusive: true });
      if (mtime > 0) await this.fs.utimes?.(file, mtime).catch(() => {});
      size = bytes.length;
    } else if (typeof data !== 'function') size = data.length;
    this.stats.attachments++;
    this.stats.bytes += size;
  }

  /** Tek bir öğedeki hata bütün içe aktarmayı durdurmaz; rapora yazılır. */
  async guard(item, fn) {
    try {
      return await fn();
    } catch (err) {
      if (['ENOSPC', 'EDQUOT', 'EROFS', 'EACCES'].includes(err?.code)) throw err; // Disk dolu ya da yazılamıyor: sürdürmek anlamsız.
      this.warn('failed', `${item}: ${String(err?.message ?? err).slice(0, 160)}`);
      return undefined;
    }
  }
}

const linkName = (path) => {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return /\.md$/i.test(base) ? base.slice(0, -3) : base;
};
