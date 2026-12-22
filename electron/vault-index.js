import { isEncrypted } from '../shared/crypt.js';
import {
  basename,
  createResolver,
  findMentions,
  fold,
  isNotePath,
  linkTextFor,
  mentionHaystack,
  mentionKey,
  noteName,
  parseNote,
  rewriteLinks,
} from '../shared/links.js';
import { planVaultReplace } from '../shared/replace.js';
import { matchNote, parseQuery } from '../shared/search.js';
import { readProps } from '../shared/table-view.js';
import { parseTasks } from '../shared/tasks.js';

/** Kasanın bellekteki indeksi. Her zaman dosyalardan yeniden üretilebilir. */
export class VaultIndex {
  /** @type {Map<string, {content: string, links: {target: string, line: number, embed: boolean}[], tags: string[], aliases: string[], folded?: string}>} */
  notes = new Map();
  /** Not olmayan dosyalar (görseller vb.) */
  files = new Set();
  #resolver = null;

  clear() {
    this.notes.clear();
    this.files.clear();
    this.#resolver = null;
  }

  setNote(path, content) {
    // Şifreli notun yalnız adı bilinir; ne şifreli yük ne de açıklama satırı aranır ya da değiştirilir.
    const encrypted = isEncrypted(content);
    if (encrypted) content = '';
    const parsed = parseNote(content);
    const old = this.notes.get(path);
    if (!old || old.aliases.join('\n') !== parsed.aliases.join('\n')) this.#resolver = null;
    this.notes.set(path, { content, ...parsed, ...(encrypted && { encrypted }) });
  }

  /** Dosyası değişmemiş bir notun önceki kaydını (şifreli işaretiyle) yeniden kullanır. */
  keep(path, note) {
    this.setNote(path, note.content);
    if (note.encrypted) this.notes.get(path).encrypted = true;
  }

  addFile(path) {
    if (!this.files.has(path)) this.#resolver = null;
    this.files.add(path);
  }

  remove(path) {
    if (this.notes.delete(path) || this.files.delete(path)) this.#resolver = null;
  }

  /** Bir klasör silindiğinde altındaki her şeyi düşürür. */
  removeTree(dir) {
    const prefix = dir + '/';
    for (const p of this.allPaths()) if (p.startsWith(prefix)) this.remove(p);
  }

  allPaths() {
    return [...this.notes.keys(), ...this.files];
  }

  resolve(target, from = '') {
    this.#resolver ??= createResolver(
      this.allPaths(),
      [...this.notes].map(([p, n]) => [p, n.aliases]),
    );
    return this.#resolver(target, from);
  }

  backlinks(path) {
    const out = [];
    for (const [from, note] of this.notes) {
      if (from === path) continue;
      const hits = note.links.filter((l) => this.resolve(l.target, from) === path);
      if (!hits.length) continue;
      const lines = note.content.split('\n');
      const seen = new Set();
      out.push({
        path: from,
        lines: hits
          .filter((l) => !seen.has(l.line) && seen.add(l.line))
          .map((l) => ({ line: l.line, text: lines[l.line].trim().slice(0, 200) })),
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * Notun adını ya da takma adlarını bağlantı kurmadan, düz metin olarak anan diğer notlar.
   * Katlanmış içerik not başına bir kez üretilip saklanır; adı hiç geçmeyen notlar satır satır taranmaz.
   * @returns {{path: string, lines: {line: number, text: string, start: number, end: number, match: string, offset: number}[]}[]}
   *   start/end: anmanın satırdaki konumu; match: özgün yazımı; text: gösterilecek kesit; offset: anmanın kesitteki yeri
   */
  unlinkedMentions(path, { maxNotes = 50, maxLines = 5 } = {}) {
    const target = this.notes.get(path);
    if (!target) return [];
    const names = [noteName(path), ...target.aliases];
    const keys = names.map((n) => mentionKey(String(n).trim())).filter((k) => [...k].length >= 3);
    if (!keys.length) return [];
    const candidates = [];
    for (const [from, note] of this.notes) {
      if (from === path) continue;
      note.folded ??= mentionHaystack(note.content);
      if (keys.some((k) => note.folded.includes(k))) candidates.push(from);
    }
    const out = [];
    for (const from of candidates.sort((a, b) => a.localeCompare(b))) {
      const note = this.notes.get(from);
      const found = findMentions(note.content, names);
      if (!found.length) continue;
      const lines = note.content.split('\n');
      out.push({
        path: from,
        lines: found.slice(0, maxLines).map((m) => ({
          line: m.line,
          start: m.start,
          end: m.end,
          match: m.text,
          ...snippet(lines[m.line], m.start, m.end),
        })),
      });
      if (out.length >= maxNotes) break;
    }
    return out;
  }

  outgoing(path) {
    const note = this.notes.get(path);
    if (!note) return [];
    const seen = new Set();
    const out = [];
    for (const l of note.links) {
      const resolved = this.resolve(l.target, path);
      const key = resolved ?? '?' + fold(l.target);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ target: l.target, path: resolved });
    }
    return out;
  }

  /** Sorguya uyan notlar; dosya adı eşleşmeleri öne gelir. Sözdizimi için shared/search.js. */
  search(query, limit = 50) {
    const groups = parseQuery(query);
    if (!groups.length) return [];
    const out = [];
    for (const [path, note] of this.notes) {
      const hit = matchNote(groups, { path, content: note.content, tags: note.tags });
      if (hit) out.push({ path, ...hit });
    }
    return out
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, limit)
      .map(({ path, hits }) => ({ path, hits }));
  }

  /**
   * Tablo görünümü (```tablo): sorguya uyan notların özellikleri; boş sorgu bütün notları verir.
   * Filtre, sıralama ve gruplama arayüzde yapılır (shared/table-view.js). Zaman damgalarını Vault ekler.
   * @param {{counts?: boolean}} [opts] counts: bağlantı / geri bağlantı sayıları da hesaplansın
   */
  tableRows(query, { counts = false } = {}) {
    const groups = parseQuery(String(query ?? ''));
    const back = new Map();
    if (counts) {
      for (const [from, note] of this.notes) {
        const seen = new Set();
        for (const l of note.links) {
          const to = this.resolve(l.target, from);
          if (!to || to === from || seen.has(to)) continue;
          seen.add(to);
          back.set(to, (back.get(to) ?? 0) + 1);
        }
      }
    }
    const out = [];
    for (const [path, note] of this.notes) {
      if (groups.length && !matchNote(groups, { path, content: note.content, tags: note.tags })) continue;
      note.table ??= readProps(note.content); // setNote her değişiklikte yeni kayıt oluşturur; önbellek eskimez.
      const row = { path, name: noteName(path), props: note.table.props, readonly: note.table.readonly, tags: note.tags };
      if (counts) Object.assign(row, { links: this.outgoing(path).length, backlinks: back.get(path) ?? 0 });
      out.push(row);
    }
    return out;
  }

  /**
   * Kasadaki görevler (`- [ ]`), not not. Ayrıştırma not değişene kadar saklanır; kasa değişince arayüz yalnız
   * değişen yolları yeniden ister.
   * @param {string[] | null} [paths] yalnız bu notlar (klasör verilirse altındakiler); verilmezse hepsi
   * @returns {{path: string, tasks: import('../shared/tasks.js').Task[]}[]} görevi olan notlar
   */
  tasks(paths = null) {
    const out = [];
    const add = (path, note) => {
      note.tasks ??= parseTasks(note.content); // setNote her değişiklikte yeni kayıt oluşturur; önbellek eskimez.
      if (note.tasks.length) out.push({ path, tasks: note.tasks });
    };
    if (!paths) {
      for (const [path, note] of this.notes) add(path, note);
      return out;
    }
    const wanted = new Set(paths);
    const dirs = paths.filter((p) => !isNotePath(p)).map((p) => p + '/');
    for (const path of wanted) if (this.notes.has(path)) add(path, this.notes.get(path));
    if (dirs.length) for (const [path, note] of this.notes) if (!wanted.has(path) && dirs.some((d) => path.startsWith(d))) add(path, note);
    return out;
  }

  /**
   * Bul ve değiştir planı: sorguya uyan notlarda neyin değişeceği (kurallar için shared/replace.js).
   * @param {{caseSensitive?: boolean, paths?: string[] | null, maxLines?: number}} [opts]
   */
  replacePlan(query, replacement, opts = {}) {
    const notes = [...this.notes].map(([path, n]) => ({ path, content: n.content, tags: n.tags }));
    return planVaultReplace(notes, String(query), String(replacement), opts);
  }

  /** `files`/`fileEdges`: notların bağlandığı ekler; graf bunları yalnızca istenirse gösterir. */
  graph() {
    const nodes = new Map();
    const edges = new Set();
    const files = new Map();
    const fileEdges = new Set();
    for (const [path, note] of this.notes) nodes.set(path, { id: path, label: noteName(path), exists: true, tags: note.tags });
    for (const [from, note] of this.notes) {
      for (const l of note.links) {
        const resolved = this.resolve(l.target, from);
        if (resolved && !isNotePath(resolved)) {
          files.set(resolved, { id: resolved, label: basename(resolved) });
          fileEdges.add(from + '\n' + resolved);
          continue;
        }
        const id = resolved ?? '?' + fold(l.target);
        if (id === from) continue;
        if (!resolved && !nodes.has(id)) nodes.set(id, { id, label: l.target, exists: false });
        edges.add(from + '\n' + id);
      }
    }
    const pairs = (set) =>
      [...set].map((e) => {
        const [source, target] = e.split('\n');
        return { source, target };
      });
    return { nodes: [...nodes.values()], edges: pairs(edges), files: [...files.values()], fileEdges: pairs(fileEdges) };
  }

  /**
   * Yollar taşınmadan ÖNCE çağrılır: taşınan dosyalara işaret eden bağlantıların
   * yeni metnini hesaplar. Dönen eşlemedeki anahtarlar notların ESKİ yollarıdır.
   * @param {Map<string, string>} mapping eski yol -> yeni yol
   * @returns {Map<string, string>} not yolu -> yeni içerik
   */
  planRename(mapping) {
    const edits = new Map();
    for (const [path, note] of this.notes) {
      const next = rewriteLinks(note.content, (target) => {
        const resolved = this.resolve(target, path);
        if (!resolved || !mapping.has(resolved)) return null;
        // Takma adla yazılmış bağlantı, not taşınsa da geçerli kalır; dokunma.
        const viaAlias = this.notes.get(resolved)?.aliases.some((a) => fold(a) === fold(target));
        return viaAlias ? null : linkTextFor(mapping.get(resolved), target);
      });
      if (next !== note.content) edits.set(path, next);
    }
    return edits;
  }

  applyRename(mapping) {
    for (const [from, to] of mapping) {
      const note = this.notes.get(from);
      if (note) {
        this.notes.delete(from);
        this.notes.set(to, note);
      } else if (this.files.delete(from)) {
        this.files.add(to);
      }
    }
    this.#resolver = null;
  }
}

/** Uzun satırlarda anmanın çevresinden bir kesit alır. offset: anmanın kesit içindeki konumu. */
function snippet(line, start, end, max = 160) {
  const lead = line.length - line.trimStart().length;
  let from = lead;
  let prefix = '';
  if (end - lead > max - 20) {
    from = Math.max(lead, start - 40);
    const space = line.indexOf(' ', from);
    if (from > lead && space >= 0 && space < start) from = space + 1;
    if (from > lead) prefix = '…';
  }
  const cut = line.slice(from, Math.max(end, from + max));
  const text = prefix + cut.trimEnd() + (from + cut.length < line.trimEnd().length ? '…' : '');
  return { text, offset: prefix.length + start - from };
}
