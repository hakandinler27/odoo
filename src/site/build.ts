// Kasayı durağan bir web sitesine çevirir. İşleme arayüz sürecinde yapılır (Markdown işleyici, KaTeX ve Mermaid
// burada); üretilen dosyalar `deps.write` / `deps.copy` ile ana sürece gönderilir. Adresler, seçim ve bağlantı
// çevirme kuralları shared/site.js içindedir.
import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import katexStyle from 'katex/dist/katex.min.css?raw';
import { stripComments } from '../../shared/extras.js';
import { L, lang } from '../../shared/i18n.js';
import { basename, dirname, extractSection, fold, noteName, splitFrontmatter, splitLink } from '../../shared/links.js';
import { isMediaPath, mediaKind, parseEmbedSize, pdfPage } from '../../shared/media.js';
import {
  buildNav,
  buildSearchIndex,
  createAssetPlanner,
  dirIndex,
  escapeHtml as esc,
  findAnchor,
  katexCss,
  noteAnchors,
  parseHref,
  pickCss,
  planSite,
  planTags,
  relativeHref,
  rootPrefix,
  siteLink,
} from '../../shared/site.js';
import { createRenderer } from '../preview';
import appStyle from '../style.css?raw';
import extrasStyle from '../styles/markdown-extras.css?raw';
import mediaStyle from '../styles/media.css?raw';
import propsStyle from '../styles/props.css?raw';
import tableStyle from '../styles/tableview.css?raw';
import tableViewStyle from '../styles/table-views.css?raw';
import tasksStyle from '../styles/tasks.css?raw';
import type { TableRow } from '../types';
import clientScript from './client.js?raw';
import siteStyle from './site.css?raw';
import { tableHtml } from './table';
import { tasksHtml } from './tasks';

export interface SiteOptions {
  title: string;
  theme: 'light' | 'dark' | 'system';
  /** Ana sayfa olacak not; null ise (ya da not dışa aktarılmıyorsa) not listesi ana sayfa olur. */
  home: string | null;
  graph: boolean;
  backlinks: boolean;
  search: boolean;
}

export interface BuildDeps {
  /** Dışa aktarılacak notlar (shared/site.js: selectNotes). */
  notes: string[];
  /** Kasadaki not olmayan dosyalar (ekler). */
  files: string[];
  tagsOf(path: string): string[];
  resolve(target: string, from: string): string | null;
  read(path: string): Promise<string>;
  tableRows(query: string, counts: boolean): Promise<TableRow[]>;
  write(relPath: string, data: string | Uint8Array): Promise<void>;
  copy(vaultPath: string, relPath: string): Promise<void>;
  progress(done: number, total: number, label: string): void;
  cancelled(): boolean;
}

export class SiteCancelled extends Error {
  override name = 'SiteCancelled';
}

type Anchors = ReturnType<typeof noteAnchors>;
type NavNode = { path: string; name: string; out: string; dirs: NavNode[]; notes: { path: string; title: string; out: string }[] };
interface Page {
  path: string;
  out: string;
  title: string;
  body: string;
  text: string;
  toc: { level: number; text: string; id: string }[];
  links: Set<string>;
}
interface Ctx {
  /** Sayfanın notu ve çıktı yolu (gömülü notlar da bu sayfaya göre bağlanır). */
  path: string;
  out: string;
  links: Set<string>;
}

/** Bu sayıdan çok not varsa gezinme ağacında yalnız açık sayfanın yolundaki klasörler açılır (sayfa boyutu için). */
const FULL_NAV_LIMIT = 400;
const fonts = import.meta.glob('/node_modules/katex/dist/fonts/*.woff2', { query: '?inline', import: 'default' }) as Record<string, () => Promise<string>>;

let mermaidLib: Promise<typeof import('mermaid')> | null = null;
let diagramSeq = 0;

/** Mermaid kaynağını açık ve koyu tema için SVG'ye çizer; çizilemezse null. */
async function drawDiagram(source: string): Promise<{ light: string; dark: string } | null> {
  const mermaid = (await (mermaidLib ??= import('mermaid'))).default;
  const draw = async (theme: 'default' | 'dark') => {
    const id = `dgm-${++diagramSeq}`;
    try {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: 'inherit' });
      return (await mermaid.render(id, source)).svg;
    } catch {
      document.getElementById(id)?.remove();
      document.getElementById('d' + id)?.remove();
      return null;
    }
  };
  const light = await draw('default');
  const dark = light == null ? null : await draw('dark');
  return light != null && dark != null ? { light, dark } : null;
}

function dataBytes(dataUrl: string): Uint8Array {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function buildSite(opts: SiteOptions, deps: BuildDeps) {
  const check = () => {
    if (deps.cancelled()) throw new SiteCancelled();
  };
  const home = opts.home && deps.notes.includes(opts.home) ? opts.home : null;
  const { pages, dirs } = planSite(deps.notes, { home }) as { pages: Map<string, string>; dirs: Map<string, string> };
  const total = pages.size;
  const fileSet = new Set(deps.files);
  const planAsset = createAssetPlanner() as (path: string) => string;
  const assets = new Map<string, string>();
  const useAsset = (path: string): string | null => {
    if (!fileSet.has(path) || !isMediaPath(path)) return null;
    const out = planAsset(path);
    assets.set(path, out);
    return out;
  };

  // ----- 1. Notları oku (bağlantı çapaları için bütün metinler önceden gerekir) -----
  const texts = new Map<string, string>();
  let done = 0;
  const queue = [...pages.keys()];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let path = queue.pop(); path != null; path = queue.pop()) {
        check();
        texts.set(path, await deps.read(path).catch(() => ''));
        deps.progress(++done, total, L('Notlar okunuyor'));
      }
    }),
  );
  const anchorCache = new Map<string, Anchors>();
  const anchorsOf = (path: string): Anchors | null => {
    const text = texts.get(path);
    if (text == null) return null;
    let hit = anchorCache.get(path);
    if (!hit) anchorCache.set(path, (hit = noteAnchors(text)));
    return hit;
  };
  const site = { pages, anchorsOf, asset: useAsset };

  // Etiket sayfaları: yalnız dışa aktarılan notların etiketleri.
  const tagNotes = new Map<string, string[]>();
  const tagNames = new Map<string, string>();
  for (const path of pages.keys()) {
    for (const tag of new Set(deps.tagsOf(path).map((t) => t.replace(/^#/, '')))) {
      const key = fold(tag);
      if (!tagNames.has(key)) tagNames.set(key, tag);
      tagNotes.set(key, [...(tagNotes.get(key) ?? []), path]);
    }
  }
  const tagOut = planTags([...tagNames.keys()]) as Map<string, string>;

  // ----- 2. Notları işle -----
  const render = createRenderer((target, from) => deps.resolve(target, from), undefined, true);
  const inert = new DOMParser().parseFromString('<!doctype html><title></title>', 'text/html'); // Kaynak yüklemeyen belge.
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const el = inert.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const handled = new WeakSet<Element>();
  const diagrams = new Map<string, Promise<{ light: string; dark: string } | null>>();
  const slots: string[] = [];
  let usesMath = false;
  const warnings: string[] = [];

  const muted = (text: string) => make('span', 'unpublished', text);
  const anchor = (href: string, cls: string, text: string) => {
    const a = make('a', cls, text);
    a.setAttribute('href', href);
    handled.add(a);
    return a;
  };
  /** Blok içerik <p> içinde kalamaz (tarayıcı paragrafı kapatır); paragraf <div class="p"> yapılır. */
  const unwrapParagraph = (el: Element, root: Element) => {
    const p = el.parentElement?.closest('p');
    if (!p || !root.contains(p)) return;
    const div = make('div', 'p');
    for (const attr of p.attributes) div.setAttribute(attr.name, attr.value);
    div.classList.add('p');
    div.append(...p.childNodes);
    p.replaceWith(div);
  };

  const tableSite = (ctx: Ctx) => ({
    rows: async (query: string, counts: boolean) => (await deps.tableRows(query, counts)).filter((row) => pages.has(row.path)),
    // İnternetteki görseller sitede yüklenmez; kapak yalnız kasadaki dosyalardan gelir.
    image: (target: string, from: string) => {
      const path = /^https?:/i.test(target) ? null : deps.resolve(target, from);
      const out = path && mediaKind(path) === 'image' ? useAsset(path) : null;
      return out ? relativeHref(ctx.out, out) : null;
    },
    noteLink: (path: string, text: string, cls: string) => `<a class="${cls}" href="${esc(relativeHref(ctx.out, pages.get(path)!))}">${esc(text)}</a>`,
    wikiLink: (inner: string, from: string) => {
      const { target, heading, alias } = splitLink(inner);
      const link = siteLink(site, target ? deps.resolve(target, from) : from, heading, ctx.out);
      const text = esc(alias || target || heading);
      return link.kind === 'none' ? `<span class="unpublished">${text}</span>` : `<a class="tv-link" href="${esc(link.href)}">${text}</a>`;
    },
  });

  /** İşlenmiş Markdown'ı siteye uyarlar: gömmeler, diyagramlar, tablolar, ekler, bağlantılar, etiketler. */
  async function fill(root: HTMLElement, from: string, ctx: Ctx, seen: string[], top: boolean) {
    const track = (path: string) => top && path !== ctx.path && ctx.links.add(path);

    for (const el of [...root.querySelectorAll<HTMLElement>('.embed[data-embed]')]) {
      const { target, heading } = splitLink(el.dataset.embed!);
      const path = target ? deps.resolve(target, from) : from;
      const shown = heading.replace(/^\^/, '');
      // Sitede olmayan (ya da yayımlanmayan) notun içeriği gömülmez; yalnız notta yazıldığı adıyla anılır.
      const written = (target || noteName(from)) + (shown ? ` › ${shown}` : '');
      const text = path && pages.has(path) ? texts.get(path) : undefined;
      const section = text == null ? null : extractSection(text, heading);
      if (!path || section == null || (target && seen.includes(path)) || seen.length > 3) {
        el.replaceWith(muted(written));
        continue;
      }
      const box = make('div', 'embed');
      const title = make('div', 'embed-title');
      title.append(anchor(relativeHref(ctx.out, pages.get(path)!, findAnchor(anchorsOf(path), heading) ?? ''), '', noteName(path) + (shown ? ` › ${shown}` : '')));
      const body = make('div', 'embed-body markdown');
      body.innerHTML = render(section, path);
      await fill(body, path, ctx, [...seen, path], false);
      box.append(title, body);
      el.replaceWith(box);
      unwrapParagraph(box, root);
      track(path);
    }

    for (const el of [...root.querySelectorAll<HTMLElement>('.diagram[data-diagram]')]) {
      const source = el.dataset.diagram ?? '';
      el.removeAttribute('data-diagram');
      let job = diagrams.get(source);
      if (!job) diagrams.set(source, (job = drawDiagram(source)));
      const svg = await job;
      if (!svg) {
        const pre = make('pre', 'diagram-source');
        pre.append(make('code', '', source));
        el.replaceWith(pre);
        continue;
      }
      // SVG metni yeniden ayrıştırılmadan, sayfa yazılırken yerine konur.
      const slot = (html: string) => `\u0001${slots.push(html) - 1}\u0002`;
      el.append(make('div', 'only-light', slot(svg.light)), make('div', 'only-dark', slot(svg.dark)));
    }

    for (const el of [...root.querySelectorAll<HTMLElement>('.tableview[data-tablo]')]) {
      const source = el.dataset.tablo ?? '';
      el.removeAttribute('data-tablo');
      el.innerHTML = await tableHtml(source, tableSite(ctx));
      for (const a of el.querySelectorAll('a, img')) handled.add(a);
    }

    // ```görevler: yalnız dışa aktarılan notlardaki görevlerin durağan listesi.
    for (const el of [...root.querySelectorAll<HTMLElement>('.tasklist[data-gorevler]')]) {
      const source = el.dataset.gorevler ?? '';
      el.removeAttribute('data-gorevler');
      el.innerHTML = tasksHtml(source, texts, ctx.path, (path, text) => tableSite(ctx).noteLink(path, text, 'tk-note'));
      for (const a of el.querySelectorAll('a')) handled.add(a);
    }

    for (const slot of [...root.querySelectorAll<HTMLElement>('.media-slot[data-media]')]) {
      const path = slot.dataset.media!;
      const kind = mediaKind(path);
      const out = useAsset(path);
      if (!out || !kind) {
        slot.replaceWith(muted(basename(path)));
        continue;
      }
      const href = relativeHref(ctx.out, out);
      const size = parseEmbedSize(slot.dataset.size ?? '');
      if (kind === 'audio' || kind === 'video') {
        const media = make(kind, `media-embed media-${kind}`);
        media.setAttribute('controls', '');
        media.setAttribute('preload', 'metadata');
        media.setAttribute('src', href);
        if (size) media.style.width = `${size.width}px`;
        if (size?.height && kind === 'video') media.style.height = `${size.height}px`;
        slot.replaceWith(media);
      } else if (kind === 'pdf') {
        const page = pdfPage(slot.dataset.fragment ?? '');
        const src = href + (page ? `#page=${page}` : '');
        const box = make('span', 'media-embed media-pdf');
        if (size) box.style.width = `${size.width}px`;
        const bar = make('span', 'media-pdf-bar');
        bar.append(make('span', 'media-name', page ? L`${basename(path)} — sayfa ${page}` : basename(path)), anchor(src, 'media-open', L('Aç')));
        const frame = make('iframe', 'media-pdf-frame');
        frame.setAttribute('src', src);
        frame.setAttribute('title', basename(path));
        frame.setAttribute('loading', 'lazy');
        if (size?.height) frame.style.height = `${size.height}px`;
        box.append(bar, frame);
        slot.replaceWith(box);
      } else {
        const img = make('img', 'media-embed media-image');
        img.setAttribute('src', href);
        img.setAttribute('alt', basename(path));
        handled.add(img);
        slot.replaceWith(img);
      }
    }

    for (const img of [...root.querySelectorAll('img')]) {
      if (handled.has(img)) continue;
      handled.add(img);
      const src = img.getAttribute('src') ?? '';
      const alt = img.getAttribute('alt') ?? '';
      if (/^data:image\//i.test(src)) continue;
      if (src.startsWith('vault-file://v/')) {
        let path = '';
        try {
          path = src.slice('vault-file://v/'.length).split('/').map(decodeURIComponent).join('/');
        } catch {}
        const out = useAsset(path);
        if (!out) {
          img.replaceWith(muted(alt || basename(path)));
          continue;
        }
        img.setAttribute('src', relativeHref(ctx.out, out));
        img.setAttribute('loading', 'lazy');
        // `![[görsel.png|300]]`: takma ad yerine genişlik.
        const size = parseEmbedSize(alt);
        if (size) {
          img.setAttribute('width', String(size.width));
          if (size.height) img.setAttribute('height', String(size.height));
          img.setAttribute('alt', basename(path));
        }
        continue;
      }
      // Site ağdan hiçbir şey yüklemez: dış görseller bağlantıya çevrilir.
      if (/^https?:\/\//i.test(src)) {
        const a = anchor(src, 'external-image', alt || src);
        a.setAttribute('rel', 'noopener noreferrer');
        img.replaceWith(a);
      } else img.replaceWith(muted(alt || src));
    }

    const linkTo = (a: HTMLAnchorElement, resolved: string | null, fragment: string) => {
      const link = siteLink(site, resolved, fragment, ctx.out);
      if (link.kind === 'none') {
        const span = muted('');
        span.append(...a.childNodes);
        a.replaceWith(span);
        return;
      }
      a.setAttribute('href', link.href);
      if (link.kind === 'page') track(link.path);
    };
    for (const a of [...root.querySelectorAll<HTMLAnchorElement>('a.wikilink[data-target]')]) {
      const { target, heading } = splitLink(a.dataset.target ?? '');
      a.removeAttribute('data-target');
      a.className = 'wikilink';
      handled.add(a);
      linkTo(a, target ? deps.resolve(target, from) : from, heading);
    }
    for (const a of [...root.querySelectorAll<HTMLAnchorElement>('a')]) {
      if (handled.has(a)) continue;
      handled.add(a);
      const href = a.getAttribute('href') ?? '';
      if (href.startsWith('#')) continue; // Dipnotlar ve sayfa içi bağlantılar.
      const parsed = parseHref(href);
      if (parsed.external) {
        if (/^(https?|mailto):/i.test(href)) a.setAttribute('rel', 'noopener noreferrer');
        else linkTo(a, null, '');
      } else linkTo(a, parsed.target ? deps.resolve(parsed.target, from) : from, parsed.fragment);
    }

    for (const el of [...root.querySelectorAll<HTMLElement>('.tag[data-tag]')]) {
      const out = tagOut.get(fold(el.dataset.tag ?? ''));
      el.removeAttribute('data-tag');
      if (out && !el.closest('a')) el.replaceWith(anchor(relativeHref(ctx.out, out), 'tag', el.textContent ?? ''));
    }
    for (const box of root.querySelectorAll('input[type=checkbox]')) box.setAttribute('disabled', '');
  }

  const rendered: Page[] = [];
  done = 0;
  for (const [path, out] of pages) {
    check();
    deps.progress(done, total, L`İşleniyor: ${noteName(path)}`);
    const text = texts.get(path) ?? '';
    const ctx: Ctx = { path, out, links: new Set() };
    const root = make('div');
    try {
      root.innerHTML = render(text, path);
      await fill(root, path, ctx, [path], true);
    } catch (err) {
      warnings.push(`${path}: ${String((err as Error)?.message ?? err)}`);
      root.replaceChildren(make('pre', '', stripComments(splitFrontmatter(text).body)));
    }
    // Başlık ve blok çapaları (gömülü notların içindekiler hariç).
    const anchors = anchorsOf(path)!;
    const own = (el: Element) => !el.closest('.embed-body');
    const toc: Page['toc'] = [];
    for (const h of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
      const hit = own(h) ? anchors.headings.find((x) => String(x.line) === h.dataset.line) : null;
      if (!hit) continue;
      h.id = hit.id;
      toc.push({ level: hit.level, text: (h.textContent ?? '').trim(), id: hit.id });
    }
    const lined = [...root.querySelectorAll<HTMLElement>('[data-line]')].filter(own);
    for (const block of anchors.blocks) {
      const el = lined.find((x) => Number(x.dataset.line) === block.line) ?? lined.filter((x) => Number(x.dataset.line) < block.line).at(-1);
      if (!el) continue;
      if (el.id) {
        const mark = make('span');
        mark.id = block.anchor;
        el.prepend(mark);
      } else el.id = block.anchor;
    }
    for (const el of root.querySelectorAll('[data-line]')) el.removeAttribute('data-line');
    const title = noteName(path);
    const first = [...root.children].find((el) => !el.classList.contains('props'));
    if (first?.tagName !== 'H1') root.prepend(make('h1', 'page-title', title));
    if (root.querySelector('.katex')) usesMath = true;
    rendered.push({
      path,
      out,
      title,
      text: opts.search ? (root.textContent ?? '').replace(/\u0001\d+\u0002/g, ' ') : '',
      body: root.innerHTML.replace(/\u0001(\d+)\u0002/g, (_m, i) => slots[Number(i)]),
      toc,
      links: ctx.links,
    });
    slots.length = 0;
    deps.progress(++done, total, L`İşleniyor: ${title}`);
  }

  // ----- 3. Sayfaları yaz -----
  const backlinks = new Map<string, string[]>();
  for (const page of rendered) for (const to of page.links) backlinks.set(to, [...(backlinks.get(to) ?? []), page.path]);
  const tree = buildNav(pages, dirs) as NavNode;
  const fullNav = total <= FULL_NAV_LIMIT;
  const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
  const byTitle = (a: string, b: string) => collator.compare(noteName(a), noteName(b));
  const hasTags = tagOut.size > 0;
  const themeAttr = opts.theme === 'system' ? '' : ` data-theme="${opts.theme}"`;

  /** Gezinme ağacı; `dir`: açık sayfanın klasörü (yoksa null). */
  const navHtml = (out: string, dir: string | null): string => {
    const list = (node: NavNode): string => {
      const items = node.dirs.map((d) => {
        const onPath = dir != null && (dir === d.path || dir.startsWith(d.path + '/'));
        if (!fullNav && !onPath) return `<li><a class="nav-folder" href="${esc(relativeHref(out, dirIndex(d.out)))}">${esc(d.name)}</a></li>`;
        return `<li><details data-dir="${esc(d.out)}"${onPath ? ' open' : ''}><summary>${esc(d.name)}</summary>${list(d)}</details></li>`;
      });
      for (const n of node.notes) {
        items.push(`<li><a href="${esc(relativeHref(out, n.out))}"${n.out === out ? ' aria-current="page"' : ''}>${esc(n.title)}</a></li>`);
      }
      return `<ul>${items.join('')}</ul>`;
    };
    return list(tree);
  };

  const layout = (page: { out: string; title: string; dir: string | null; main: string; toc?: string; crumbs?: string }) => {
    const base = rootPrefix(page.out);
    const link = (to: string, text: string) => `<a href="${esc(relativeHref(page.out, to))}"${to === page.out ? ' aria-current="page"' : ''}>${text}</a>`;
    const extra = [hasTags ? link('etiketler/index.html', L('Etiketler')) : '', opts.graph ? link('graf.html', L('Graf')) : ''].filter(Boolean).join('');
    const head = page.out === 'index.html' ? esc(opts.title) : `${esc(page.title)} — ${esc(opts.title)}`;
    return (
      `<!doctype html>\n<html lang="${lang()}"${themeAttr}>\n<head>\n<meta charset="utf-8">\n` +
      `<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Onedaisy Note">\n` +
      `<title>${head}</title>\n<link rel="stylesheet" href="${base}assets/site.css">\n<script src="${base}assets/site.js"></script>\n</head>\n` +
      `<body data-root="${base}">\n<input type="checkbox" id="_nav" class="nav-check" aria-hidden="true" tabindex="-1">\n` +
      `<header class="site-header"><label for="_nav" class="nav-toggle" title="${L('Gezinme')}">☰</label>` +
      `<a class="site-title" href="${base}index.html">${esc(opts.title)}</a>` +
      `<nav class="site-links">${extra}</nav>` +
      (opts.search ? `<div class="site-search" role="search" hidden><input type="search" placeholder="${L('Ara…')}" aria-label="${L('Sitede ara')}" autocomplete="off" spellcheck="false"><div class="search-results" hidden></div></div>` : '') +
      `<button class="theme-toggle" type="button" title="${L('Açık / koyu tema')}" aria-label="${L('Açık / koyu tema')}" hidden><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg></button></header>\n` +
      `<div class="site-body">\n<nav class="site-nav" aria-label="${L('Notlar')}">${navHtml(page.out, page.dir)}${extra ? `<ul class="nav-extra">${extra.replace(/<a /g, '<li><a ').replace(/<\/a>/g, '</a></li>')}</ul>` : ''}</nav>\n` +
      `<main class="site-main">\n${page.crumbs ?? ''}${page.main}\n</main>\n${page.toc ?? ''}</div>\n</body>\n</html>\n`
    );
  };

  /** Klasör yolu kırıntıları: site › Klasör › Alt klasör. */
  const crumbs = (out: string, dir: string) => {
    const parts = dir ? dir.split('/') : [];
    const items = parts.map((name, i) => {
      const path = parts.slice(0, i + 1).join('/');
      return `<a href="${esc(relativeHref(out, dirIndex(dirs.get(path) ?? '')))}">${esc(name)}</a>`;
    });
    if (!items.length) return '';
    return `<div class="crumbs"><a href="${esc(relativeHref(out, 'index.html'))}">${esc(opts.title)}</a>${items.map((x) => `<span class="sep">›</span>${x}`).join('')}</div>\n`;
  };
  const noteItem = (out: string, path: string, showDir = false) =>
    `<li><a href="${esc(relativeHref(out, pages.get(path)!))}">${esc(noteName(path))}</a>${showDir && dirname(path) ? `<span class="dir">${esc(dirname(path))}</span>` : ''}</li>`;

  let written = 0;
  const write = async (rel: string, data: string | Uint8Array) => {
    check();
    await deps.write(rel, data);
    written++;
  };

  done = 0;
  for (const page of rendered) {
    const back = opts.backlinks ? [...new Set(backlinks.get(page.path) ?? [])].sort(byTitle) : [];
    const main =
      `<article class="markdown">${page.body}</article>` +
      (back.length ? `\n<section class="backlinks"><h2>${L('Geri bağlantılar')}</h2><ul>${back.map((p) => noteItem(page.out, p)).join('')}</ul></section>` : '');
    const toc =
      page.toc.length >= 3
        ? `<aside class="site-toc" aria-label="${L('Ana hat')}"><h2>${L('Bu sayfada')}</h2><ul>${page.toc.map((h) => `<li><a class="l${h.level}" href="#${encodeURIComponent(h.id)}">${esc(h.text)}</a></li>`).join('')}</ul></aside>\n`
        : '';
    await write(page.out, layout({ out: page.out, title: page.title, dir: dirname(page.path), main, toc, crumbs: crumbs(page.out, dirname(page.path)) }));
    deps.progress(++done, total, L('Sayfalar yazılıyor'));
    page.body = '';
  }

  // Klasör dizinleri (ana sayfa notu yoksa kök dizin ana sayfa olur).
  const walk = async (node: NavNode) => {
    const out = dirIndex(node.out);
    if (node.path || !home) {
      const items = [
        ...node.dirs.map((d) => `<li class="folder"><a href="${esc(relativeHref(out, dirIndex(d.out)))}">${esc(d.name)}</a></li>`),
        ...node.notes.map((n) => noteItem(out, n.path)),
      ];
      const title = node.path ? node.name : opts.title;
      const main = `<article class="markdown"><h1>${esc(title)}</h1></article>\n<ul class="page-list">${items.join('')}</ul>`;
      await write(out, layout({ out, title, dir: node.path, main, crumbs: crumbs(out, dirname(node.path)) }));
    }
    for (const d of node.dirs) await walk(d);
  };
  await walk(tree);

  // Etiket sayfaları: alt etiketli notlar üst etiketin sayfasında da listelenir.
  if (hasTags) {
    const keys = [...tagOut.keys()].sort((a, b) => collator.compare(a, b));
    const notesOf = (key: string) => [...new Set(keys.filter((k) => k === key || k.startsWith(key + '/')).flatMap((k) => tagNotes.get(k) ?? []))].sort(byTitle);
    const index = 'etiketler/index.html';
    const cloud = keys.map((k) => `<li><a class="tag" href="${esc(relativeHref(index, tagOut.get(k)!))}">#${esc(tagNames.get(k)!)}</a><span class="count">${notesOf(k).length}</span></li>`);
    await write(index, layout({ out: index, title: L('Etiketler'), dir: null, main: `<article class="markdown"><h1>${L('Etiketler')}</h1><ul class="tag-cloud">${cloud.join('')}</ul></article>` }));
    for (const key of keys) {
      const out = tagOut.get(key)!;
      const title = '#' + tagNames.get(key)!;
      const main = `<div class="crumbs"><a href="${esc(relativeHref(out, index))}">${L('Etiketler')}</a></div>\n<article class="markdown"><h1>${esc(title)}</h1></article>\n<ul class="page-list">${notesOf(key).map((p) => noteItem(out, p, true)).join('')}</ul>`;
      await write(out, layout({ out, title, dir: null, main }));
    }
  }

  if (opts.graph) {
    const main = `<article class="markdown"><h1>${L('Graf')}</h1></article>\n${graphSvg(rendered, pages)}\n<p class="graph-hint">${L('Tekerlek: yakınlaştır · Sürükle: kaydır · Tıkla: notu aç')}</p>`;
    await write('graf.html', layout({ out: 'graf.html', title: L('Graf'), dir: null, main }));
  }

  if (opts.search) {
    const json = JSON.stringify(buildSearchIndex(rendered.map((p) => ({ title: p.title, url: p.out, text: p.text }))));
    await write('search.json', json);
    // Aynı dizin betik olarak: `file://` altında fetch çalışmadığı için site bunu <script> ile yükler.
    await write('assets/search-data.js', `window.__defterSearch=${json.replace(/</g, '\\u003c')};\n`);
  }

  // ----- 4. Stil, betik, yazı tipleri ve ekler -----
  const css =
    `/* ${L('Onedaisy Note ile oluşturuldu.')} */\n` +
    pickCss([appStyle, extrasStyle, propsStyle, mediaStyle, tableStyle, tableViewStyle, tasksStyle].join('\n')) +
    siteStyle +
    (usesMath ? '\n' + katexCss(katexStyle) + '\n' : '');
  await write('assets/site.css', css);
  // i18n-ignore
  await write('assets/site.js', clientScript.replace("'Sonuç yok'", () => `'${L('Sonuç yok')}'`));
  await write('.nojekyll', '');
  if (usesMath) {
    for (const [file, load] of Object.entries(fonts)) await write(`assets/fonts/${basename(file)}`, dataBytes(await load()));
  }
  let copied = 0;
  for (const [path, out] of assets) {
    check();
    deps.progress(copied, assets.size, L('Ekler kopyalanıyor'));
    try {
      await deps.copy(path, out);
      copied++;
    } catch (err) {
      warnings.push(`${path}: ${String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
    }
  }
  return { pages: total, files: written + copied, assets: copied, warnings };
}

/** Bağlantı grafı: konumlar burada (d3-force ile) hesaplanır, sayfaya durağan SVG olarak yazılır. */
function graphSvg(rendered: Page[], pages: Map<string, string>): string {
  interface GNode extends SimulationNodeDatum {
    i: number;
    page: Page;
    degree: number;
  }
  const nodes: GNode[] = rendered.map((page, i) => ({ i, page, degree: 0 }));
  const at = new Map(rendered.map((p, i) => [p.path, i]));
  const seen = new Set<string>();
  const edges: [number, number][] = [];
  for (const page of rendered) {
    for (const to of page.links) {
      const a = at.get(page.path)!;
      const b = at.get(to);
      if (b == null || a === b) continue;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([a, b]);
      nodes[a].degree++;
      nodes[b].degree++;
    }
  }
  const sim = forceSimulation(nodes)
    .force('link', forceLink(edges.map(([source, target]) => ({ source, target }))).distance(70).strength(0.5))
    .force('charge', forceManyBody().strength(-220).distanceMax(600))
    .force('x', forceX(0).strength(0.06))
    .force('y', forceY(0).strength(0.06))
    .stop();
  sim.tick(nodes.length > 1500 ? 120 : 300);
  const r = (n: GNode) => 4 + Math.sqrt(n.degree) * 1.6;
  const xs = nodes.map((n) => n.x ?? 0);
  const ys = nodes.map((n) => n.y ?? 0);
  const pad = 60;
  const minX = Math.min(0, ...xs) - pad;
  const minY = Math.min(0, ...ys) - pad;
  const w = Math.max(0, ...xs) - minX + pad;
  const h = Math.max(0, ...ys) - minY + pad;
  const f = (v: number | undefined) => (v ?? 0).toFixed(1);
  const lines = edges.map(([a, b]) => `<line class="edge" data-a="${a}" data-b="${b}" x1="${f(nodes[a].x)}" y1="${f(nodes[a].y)}" x2="${f(nodes[b].x)}" y2="${f(nodes[b].y)}"/>`);
  const dots = nodes.map(
    (n) =>
      `<a href="${esc(relativeHref('graf.html', pages.get(n.page.path)!))}"><g class="node" data-id="${n.i}" transform="translate(${f(n.x)} ${f(n.y)})">` +
      `<circle r="${r(n).toFixed(1)}"/><text y="${(-r(n) - 5).toFixed(1)}">${esc(n.page.title)}</text><title>${esc(n.page.title)}</title></g></a>`,
  );
  return (
    `<div class="site-graph-wrap"><svg class="site-graph${nodes.length > 60 ? ' dense' : ''}" viewBox="${f(minX)} ${f(minY)} ${f(w)} ${f(h)}" ` +
    `preserveAspectRatio="xMidYMid meet" role="img" aria-label="${L('Notların bağlantı grafı')}">${lines.join('')}${dots.join('')}</svg></div>`
  );
}
