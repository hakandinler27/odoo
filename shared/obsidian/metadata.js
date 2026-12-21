// Obsidian'ın CachedMetadata yapısının ucuz bir karşılığı: satır tarayarak frontmatter, başlık,
// bağlantı, gömme, etiket, bölüm, liste öğesi ve blok kimliklerini çıkarır (tam bir Markdown ayrıştırıcı değildir).
import { frontmatterBlock } from '../props.js';
import { parseYaml } from './yaml.js';

/**
 * @typedef {{ line: number, col: number, offset: number }} Loc
 * @typedef {{ start: Loc, end: Loc }} Pos
 */

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const MDLINK_RE = /(!?)\[([^\[\]\n]*)\]\(([^()\s]+)(?:\s+"[^"]*")?\)/g;
const TAG_RE = /(?<=^|\s)#(?!\d+(?:[\s.,;:!?)]|$))[\p{L}\p{N}_][\p{L}\p{N}_/-]*/gu;
const BLOCK_ID_RE = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\[(.)\]\s)?/;

/** Satır içi kod aralıklarını aynı uzunlukta boşlukla değiştirir (konumlar bozulmasın). */
const blankCode = (line) => line.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));

/**
 * @param {string} text notun tamamı
 * @returns {Record<string, any>} CachedMetadata benzeri nesne
 */
export function buildFileCache(text) {
  const src = String(text ?? '');
  const lines = src.split('\n');
  const starts = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  const loc = (line, col) => ({ line, col, offset: starts[line] + col });
  const span = (line, from, to) => ({ start: loc(line, from), end: loc(line, to) });
  const lineLen = (i) => lines[i].replace(/\r$/, '').length;

  /** @type {Record<string, any>} */
  const cache = {};
  const sections = [];
  const headings = [];
  const links = [];
  const embeds = [];
  const tags = [];
  const listItems = [];
  const blocks = {};

  let first = 0;
  const fm = frontmatterBlock(src);
  if (fm) {
    const endLine = src.slice(0, fm.end).replace(/\n$/, '').split('\n').length - 1;
    let data = null;
    try {
      data = parseYaml(fm.yaml);
    } catch {}
    cache.frontmatter = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    cache.frontmatterPosition = { start: loc(0, 0), end: loc(endLine, lineLen(endLine)) };
    sections.push({ type: 'yaml', position: cache.frontmatterPosition });
    first = endLine + 1;
  }

  let fence = null; // { marker, start }
  let open = null; // açık paragraf/liste/alıntı/tablo bölümü: { type, start, end }
  const close = () => {
    if (open) sections.push({ type: open.type, position: { start: loc(open.start, 0), end: loc(open.end, lineLen(open.end)) }, ...(open.id ? { id: open.id } : {}) });
    open = null;
  };
  /** Liste öğelerinin üstlerini bulmak için girinti yığını. */
  let stack = [];

  for (let i = first; i < lines.length; i++) {
    const raw = lines[i].replace(/\r$/, '');
    const trimmed = raw.trim();
    if (fence) {
      if (new RegExp('^\\s*' + fence.marker[0] + '{' + fence.marker.length + ',}\\s*$').test(raw)) {
        sections.push({ type: 'code', position: { start: loc(fence.start, 0), end: loc(i, raw.length) } });
        fence = null;
      }
      continue;
    }
    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (fenceOpen) {
      close();
      stack = [];
      fence = { marker: fenceOpen[1], start: i };
      continue;
    }
    if (!trimmed) {
      close();
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(raw);
    let type = 'paragraph';
    if (h) {
      close();
      stack = [];
      headings.push({ heading: h[2].trim(), level: h[1].length, position: span(i, 0, raw.length) });
      sections.push({ type: 'heading', position: span(i, 0, raw.length) });
      type = 'heading';
    } else if (/^\s*(?:[-*_]\s*){3,}$/.test(raw) && !LIST_RE.test(raw)) {
      close();
      sections.push({ type: 'thematicBreak', position: span(i, 0, raw.length) });
      type = 'thematicBreak';
    } else {
      const li = LIST_RE.exec(raw);
      type = li ? 'list' : trimmed.startsWith('>') ? (/^>\s*\[!/.test(trimmed) ? 'callout' : 'blockquote') : trimmed.startsWith('|') ? 'table' : 'paragraph';
      // Liste içindeki girintili devam satırları listeye, alıntı/tablo satırları kendi bölümüne eklenir.
      const continues =
        open &&
        (open.type === type ||
          (open.type === 'list' && /^\s+\S/.test(raw)) ||
          (open.type === 'paragraph' && type !== 'list') ||
          ((open.type === 'callout' || open.type === 'blockquote') && trimmed.startsWith('>')));
      if (continues) open.end = i;
      else {
        close();
        if (type !== 'list') stack = [];
        open = { type, start: i, end: i };
      }
      if (li) {
        const indent = li[1].replace(/\t/g, '    ').length;
        while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
        const parent = stack.length ? stack[stack.length - 1].line : -(open.start + 1);
        const item = { position: span(i, li[1].length, raw.length), parent };
        if (li[3] !== undefined) item.task = li[3];
        const id = BLOCK_ID_RE.exec(raw);
        if (id) item.id = id[1];
        listItems.push(item);
        stack.push({ indent, line: i });
      }
    }
    const id = BLOCK_ID_RE.exec(raw);
    if (id && type !== 'heading') {
      const startLine = open ? (open.type === 'list' ? i : open.start) : i;
      blocks[id[1]] = { id: id[1], position: { start: loc(startLine, 0), end: loc(i, raw.length) } };
      if (open && open.type !== 'list') open.id = id[1];
    }
    // Satır içi öğeler (satır içi kod dışında).
    const line = blankCode(raw);
    for (const m of line.matchAll(WIKILINK_RE)) {
      const inner = m[2];
      const bar = inner.indexOf('|');
      const link = (bar < 0 ? inner : inner.slice(0, bar)).trim();
      const entry = { link, original: m[0], position: span(i, m.index, m.index + m[0].length) };
      entry.displayText = bar < 0 ? link.replace(/^#/, '').replace(/#\^?/g, ' > ') : inner.slice(bar + 1).trim();
      (m[1] ? embeds : links).push(entry);
    }
    for (const m of line.matchAll(MDLINK_RE)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(m[3])) continue; // Dış adresler bağlantı indeksine girmez.
      let link = m[3];
      try {
        link = decodeURIComponent(link);
      } catch {}
      (m[1] ? embeds : links).push({ link, original: m[0], displayText: m[2], position: span(i, m.index, m.index + m[0].length) });
    }
    for (const m of line.replace(WIKILINK_RE, (x) => ' '.repeat(x.length)).matchAll(TAG_RE)) {
      tags.push({ tag: m[0], position: span(i, m.index, m.index + m[0].length) });
    }
  }
  if (fence) sections.push({ type: 'code', position: { start: loc(fence.start, 0), end: loc(lines.length - 1, lineLen(lines.length - 1)) } });
  close();

  if (sections.length) cache.sections = sections.sort((a, b) => a.position.start.offset - b.position.start.offset);
  if (headings.length) cache.headings = headings;
  if (links.length) cache.links = links.sort((a, b) => a.position.start.offset - b.position.start.offset);
  if (embeds.length) cache.embeds = embeds.sort((a, b) => a.position.start.offset - b.position.start.offset);
  if (tags.length) cache.tags = tags;
  if (listItems.length) cache.listItems = listItems;
  if (Object.keys(blocks).length) cache.blocks = blocks;
  return cache;
}

const asList = (value) => {
  if (value == null) return null;
  const items = Array.isArray(value) ? value : String(value).split(/[,\n]/);
  const out = items.map((x) => String(x ?? '').trim()).filter(Boolean);
  return out.length ? out : null;
};

/** Frontmatter'dan bir alan (anahtar adı ya da düzenli ifade). */
export function parseFrontMatterEntry(frontmatter, key) {
  if (!frontmatter || typeof frontmatter !== 'object') return null;
  for (const [k, v] of Object.entries(frontmatter)) {
    if (key instanceof RegExp ? key.test(k) : k === key) return v;
  }
  return null;
}

/** @returns {string[] | null} başında # olan etiketler */
export function parseFrontMatterTags(frontmatter) {
  const raw = parseFrontMatterEntry(frontmatter, /^tags?$/i);
  const items = Array.isArray(raw) ? raw : raw == null ? null : String(raw).split(/[,\s]+/);
  const out = (items ?? []).map((t) => String(t ?? '').trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : '#' + t));
  return out.length ? out : null;
}

/** @returns {string[] | null} */
export function parseFrontMatterAliases(frontmatter) {
  return asList(parseFrontMatterEntry(frontmatter, /^alias(es)?$/i));
}

/** Gövdedeki ve frontmatter'daki bütün etiketler (# ile). @returns {string[] | null} */
export function getAllTags(cache) {
  if (!cache) return null;
  return [...new Set([...(parseFrontMatterTags(cache.frontmatter) ?? []), ...(cache.tags ?? []).map((t) => t.tag)])];
}
