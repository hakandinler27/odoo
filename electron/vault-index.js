import { createResolver, fold, isNotePath, linkTextFor, noteName, parseNote, rewriteLinks } from '../shared/links.js';
import { matchNote, parseQuery } from '../shared/search.js';

/** Kasanın bellekteki indeksi. Her zaman dosyalardan yeniden üretilebilir. */
export class VaultIndex {
  /** @type {Map<string, {content: string, links: {target: string, line: number, embed: boolean}[], tags: string[], aliases: string[]}>} */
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
    const parsed = parseNote(content);
    const old = this.notes.get(path);
    if (!old || old.aliases.join('\n') !== parsed.aliases.join('\n')) this.#resolver = null;
    this.notes.set(path, { content, ...parsed });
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

  graph() {
    const nodes = new Map();
    const edges = new Set();
    for (const path of this.notes.keys()) nodes.set(path, { id: path, label: noteName(path), exists: true });
    for (const [from, note] of this.notes) {
      for (const l of note.links) {
        const resolved = this.resolve(l.target, from);
        if (resolved && !isNotePath(resolved)) continue;
        const id = resolved ?? '?' + fold(l.target);
        if (id === from) continue;
        if (!resolved && !nodes.has(id)) nodes.set(id, { id, label: l.target, exists: false });
        edges.add(from + '\n' + id);
      }
    }
    return {
      nodes: [...nodes.values()],
      edges: [...edges].map((e) => {
        const [source, target] = e.split('\n');
        return { source, target };
      }),
    };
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
