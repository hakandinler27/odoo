// PDF görüntüleyici (PDF.js): metin seçimi, arama, yakınlaştırma, sayfa küçük resimleri, içindekiler ve vurgular.
// Bu modül (ve PDF.js) yalnız bir PDF sekmesi açılınca yüklenir (src/fileview.ts → import()). Çalışan betik,
// karakter eşlemeleri ve yazı tipleri uygulamanın içinden gelir; ağdan ya da `eval` ile hiçbir şey yüklenmez.
// PDF baytları IPC ile okunur (CSP `connect-src` vault-file:// adresine fetch yapmaya izin vermez).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// Sıra önemli: görüntüleyici bileşenleri `globalThis.pdfjsLib`i okur, onu da üstteki modül kurar.
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&url';
import { basename } from '../shared/links.js';
import { formatTarget, HIGHLIGHT_COLORS, mergeBoxes, NO_QUOTE, parseTarget } from '../shared/pdfnotes.js';
import { L } from './i18n';
import { icon } from './icons';
import type { PdfHighlight, PdfRect } from './pdfnotes';
import './styles/pdfview.css';
import { contextMenu, debounce, h, toast } from './ui';

// Küçük dosyalar `data:` adresine gömülmesin diye no-inline (CSP `data:` adresine fetch'e izin vermez).
const dataFiles = {
  ...(import.meta.glob('/node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?url&no-inline', import: 'default', eager: true }) as Record<string, string>),
  ...(import.meta.glob('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url&no-inline', import: 'default', eager: true }) as Record<string, string>),
  ...(import.meta.glob('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm', { query: '?url&no-inline', import: 'default', eager: true }) as Record<string, string>),
};
const dataUrls = new Map(Object.entries(dataFiles).map(([path, url]) => [basename(path), url]));

/** PDF.js'in istediği yardımcı dosyaları (karakter eşlemesi, yazı tipi, görüntü çözücü) paketten okur. */
class BundledData {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = dataUrls.get(filename);
    if (!url) throw new Error(L`Pakette yok: ${filename}`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

/** Türkçe ı/İ: Unicode büyük/küçük eşlemesi ı ile I'yı eşlemez; aramada dördü de aynı harf sayılır (uzunluk değişmez). */
const foldI = (s: string) => s.replace(/[ıIİ]/g, 'i');
class Finder extends PDFFindController {
  match(query: string | string[], text: string, page: number) {
    return super.match(Array.isArray(query) ? query.map(foldI) : foldI(query), foldI(text), page);
  }
}

export interface PdfViewHost {
  read(path: string): Promise<Uint8Array>;
  /** PDF'in vurguları (vurgu notundan); not yoksa boş. */
  highlights(path: string): Promise<PdfHighlight[]>;
  add(path: string, hl: Omit<PdfHighlight, 'id'>): Promise<string>;
  update(path: string, id: string, patch: { color?: string; comment?: string }): Promise<void>;
  remove(path: string, id: string): Promise<void>;
  /** Vurguyu nottaki yerinde gösterir. */
  openNote(path: string, id: string): void;
  /** `[[belge.pdf#…|belge, s. 3]]` */
  link(path: string, fragment: string, page: number): string;
  openExternal(url: string): void;
}

interface SavedPlace {
  page: number;
  left: number;
  top: number;
  scale: string;
}
/** Sekmeler arasında geçince PDF kaldığı yerden açılsın (yalnız bellekte). */
const places = new Map<string, SavedPlace>();
let sideOpen = false;
let sideTab: 'pages' | 'outline' | 'marks' = 'pages';

const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const iconBtn = (name: string, title: string, run: () => void) => {
  const b = h('button', { className: 'icon-btn', type: 'button', title, ariaLabel: title, onclick: run });
  b.append(icon(name));
  return b;
};
/** Rengin dosyadaki adı (HIGHLIGHT_COLORS) her dilde aynıdır; yalnız gösterimi çevrilir. i18n-ignore */
const COLOR_TITLES: Record<string, string> = { sarı: L('Sarı'), yeşil: L('Yeşil'), mavi: L('Mavi'), kırmızı: L('Kırmızı') };
const colorTitle = (c: string) => COLOR_TITLES[c] ?? c;

type PageView = { div: HTMLElement; viewport: { width: number; height: number; convertToPdfPoint(x: number, y: number): number[]; convertToViewportPoint(x: number, y: number): number[] } };

/** Verilen kaba bir PDF açar. `bar`: görüntüleyici çubuğunda araçların konacağı yer. */
export function openPdf(body: HTMLElement, bar: HTMLElement, path: string, fragment: string, host: PdfViewHost) {
  const abort = new AbortController();
  const { signal } = abort;
  let disposed = false;
  let doc: pdfjs.PDFDocumentProxy | null = null;
  let task: pdfjs.PDFDocumentLoadingTask | null = null;
  let marks: PdfHighlight[] = [];
  /** Belge hazır olunca gidilecek yer. */
  let wanted: string | null = fragment || null;
  let ready = false;

  // ---------- İskelet ----------

  const viewerEl = h('div', { className: 'pdfViewer' });
  const scroll = h('div', { className: 'pdfv-scroll', tabIndex: 0 }, viewerEl);
  scroll.setAttribute('role', 'document');
  scroll.setAttribute('aria-label', basename(path));
  const status = h('div', { className: 'pdfv-status' }, L('PDF açılıyor…'));
  const popup = h('div', { className: 'pdfv-popup', hidden: true });
  popup.setAttribute('role', 'toolbar');
  popup.setAttribute('aria-label', L('Seçimi vurgula'));
  const main = h('div', { className: 'pdfv-main' }, scroll, status, popup);
  const sideBody = h('div', { className: 'pdfv-side-body' });
  const sideTabs = h('div', { className: 'segmented' });
  const side = h('aside', { className: 'pdfv-side', hidden: !sideOpen }, sideTabs, sideBody);
  const root = h('div', { className: 'pdfv' }, side, main);
  body.replaceChildren(root);

  // ---------- PDF.js ----------

  const worker = new Worker(workerUrl, { type: 'module' });
  const pdfWorker = new pdfjs.PDFWorker({ port: worker as never });
  const eventBus = new EventBus();
  const links = new PDFLinkService({ eventBus });
  const finder = new Finder({ eventBus, linkService: links });
  const viewer = new PDFViewer({
    container: scroll,
    viewer: viewerEl,
    eventBus,
    linkService: links,
    findController: finder,
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    enableSelectionRendering: false,
    abortSignal: signal,
  } as never);
  links.setViewer(viewer);
  const pageView = (n: number) => viewer.getPageView(n - 1) as PageView | undefined;

  async function load(password?: string) {
    try {
      const data = await host.read(path);
      if (disposed) return;
      task = pdfjs.getDocument({
        data,
        password,
        worker: pdfWorker,
        BinaryDataFactory: BundledData,
        cMapUrl: 'cmaps/',
        standardFontDataUrl: 'fonts/',
        wasmUrl: 'wasm/',
        useWorkerFetch: false,
        disableWorkerRendering: true,
        verbosity: 0,
      } as never);
      // Parolalı PDF: parola yalnız bellekte kullanılır.
      task.onPassword = (submit: (password: string) => void, reason: number) => askPassword(submit, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
      const next = await task.promise;
      if (disposed) return;
      doc = next;
      status.hidden = true;
      viewer.setDocument(next);
      links.setDocument(next);
      total.textContent = `/ ${next.numPages}`;
      pageInput.max = String(next.numPages);
    } catch (err) {
      if (disposed) return;
      status.hidden = false;
      const name = (err as Error)?.name;
      status.textContent = name === 'InvalidPDFException' ? L('Bu dosya geçerli bir PDF değil ya da bozuk.') : L`PDF açılamadı: ${message(err)}`;
      status.classList.add('error');
    }
  }

  function askPassword(submit: (password: string) => void, wrong: boolean) {
    const input = h('input', { type: 'password', placeholder: L('PDF parolası'), autocomplete: 'off' });
    const form = h('form', { className: 'pdfv-password' }, h('div', {}, L('Bu PDF parola korumalı.')), input, h('div', { className: 'error' }, wrong ? L('Parola yanlış.') : ''), h('button', { className: 'primary', type: 'submit' }, L('Aç')));
    form.onsubmit = (e) => {
      e.preventDefault();
      status.textContent = L('PDF açılıyor…');
      submit(input.value);
    };
    status.replaceChildren(form);
    input.focus();
  }

  eventBus.on('pagesinit', () => {
    const place = places.get(path);
    viewer.currentScaleValue = place?.scale ?? 'page-width';
    if (!place && viewer.currentScale > 1.6) viewer.currentScaleValue = '1.6';
    ready = true;
    if (wanted != null) goto(wanted);
    else if (place) scrollTo(place.page, place.left, place.top);
    wanted = null;
    drawSide();
    syncBar();
  });
  // Sayfa (yeniden) çizilince vurgular da üstüne konur; yakınlaştırınca PDF.js sayfanın içini boşaltır.
  eventBus.on('pagerendered', ({ pageNumber }: { pageNumber: number }) => drawMarks(pageNumber));
  eventBus.on('textlayerrendered', ({ pageNumber }: { pageNumber: number }) => drawMarks(pageNumber));
  eventBus.on('pagechanging', () => syncBar());
  eventBus.on('scalechanging', () => syncBar());
  eventBus.on('updateviewarea', ({ location: at }: { location: { pageNumber: number; left: number; top: number } }) => {
    if (ready && !disposed) places.set(path, { page: at.pageNumber, left: at.left, top: at.top, scale: viewer.currentScaleValue });
  });

  const scrollTo = (page: number, left: number | null, top: number | null) =>
    viewer.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: 'XYZ' }, left, top, null] as never, allowNegativeOffset: true });

  // ---------- Araç çubuğu ----------

  const pageInput = h('input', { type: 'number', className: 'pdfv-page', min: '1', ariaLabel: L('Sayfa'), title: L('Sayfaya git') });
  const total = h('span', { className: 'pdfv-total' });
  const zoomLabel = h('button', { type: 'button', className: 'pdfv-zoom', title: L('Genişliğe sığdır') });
  const sideBtn = iconBtn('panel-left', L('Sayfalar, içindekiler ve vurgular'), () => {
    sideOpen = !!side.hidden;
    side.hidden = !sideOpen;
    sideBtn.classList.toggle('on', sideOpen);
    drawSide();
  });
  sideBtn.classList.toggle('on', sideOpen);
  const zoom = (steps: number, origin?: [number, number], factor?: number) => {
    if (doc) viewer.updateScale({ drawingDelay: 300, steps: factor ? undefined : steps, scaleFactor: factor, origin } as never);
  };
  pageInput.onchange = () => {
    const n = Math.round(Number(pageInput.value));
    if (doc && n >= 1 && n <= doc.numPages) viewer.currentPageNumber = n;
    scroll.focus({ preventScroll: true }); // Odak kutuda kalırsa sayı kaydırdıkça güncellenmez.
    syncBar();
  };
  zoomLabel.onclick = () => (viewer.currentScaleValue = 'page-width');
  bar.replaceChildren(
    sideBtn,
    pageInput,
    total,
    iconBtn('zoom-out', L('Uzaklaştır (Ctrl+tekerlek)'), () => zoom(-1)),
    zoomLabel,
    iconBtn('zoom-in', L('Yakınlaştır (Ctrl+tekerlek)'), () => zoom(1)),
    iconBtn('search', L('PDF içinde ara (Ctrl+F)'), () => openFind()),
  );
  function syncBar() {
    if (document.activeElement !== pageInput || !pageInput.value) pageInput.value = String(viewer.currentPageNumber);
    zoomLabel.textContent = L`%${Math.round(viewer.currentScale * 100)}`;
    for (const el of sideBody.querySelectorAll<HTMLElement>('.pdfv-thumb')) {
      const on = Number(el.dataset.page) === viewer.currentPageNumber;
      if (on && !el.classList.contains('on')) el.scrollIntoView({ block: 'nearest' });
      el.classList.toggle('on', on);
    }
  }
  scroll.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(0, [e.clientX, e.clientY], Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300));
    },
    { passive: false, signal },
  );
  // Dokunmatik: iki parmakla yakınlaştırma.
  let pinch = 0;
  const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroll.addEventListener('touchstart', (e) => void (pinch = e.touches.length === 2 ? spread(e.touches) : 0), { passive: true, signal });
  scroll.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length !== 2 || !pinch) return;
      e.preventDefault();
      const next = spread(e.touches);
      if (Math.abs(next / pinch - 1) < 0.02) return;
      zoom(0, [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2], next / pinch);
      pinch = next;
    },
    { passive: false, signal },
  );
  // Bölme yeniden boyutlanınca "genişliğe sığdır" korunur.
  const resize = new ResizeObserver(
    debounce(() => {
      if (!disposed && ready && scroll.clientWidth && /^(page-|auto)/.test(viewer.currentScaleValue)) viewer.currentScaleValue = viewer.currentScaleValue;
    }, 100),
  );
  resize.observe(scroll);

  // ---------- Arama ----------

  const findInput = h('input', { type: 'text', placeholder: L('PDF içinde ara…'), spellcheck: false, ariaLabel: L('PDF içinde ara') });
  const findInfo = h('span', { className: 'pdfv-find-info' });
  findInfo.setAttribute('aria-live', 'polite');
  const findBar = h(
    'div',
    { className: 'pdfv-find', hidden: true },
    findInput,
    findInfo,
    iconBtn('arrow-left', L('Önceki (Shift+Enter)'), () => find(true, true)),
    iconBtn('arrow-right', L('Sonraki (Enter)'), () => find(true, false)),
    iconBtn('x', L('Kapat (Esc)'), () => closeFind()),
  );
  main.append(findBar);
  function find(again: boolean, back: boolean) {
    if (!doc) return;
    eventBus.dispatch('find', {
      source: root,
      type: again ? 'again' : '',
      query: findInput.value.trim(),
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: back,
      matchDiacritics: false,
    });
    if (!findInput.value.trim()) findInfo.textContent = '';
  }
  const findSoon = debounce(() => find(false, false), 200);
  findInput.addEventListener('input', () => findSoon());
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.preventDefault(), find(true, e.shiftKey));
    if (e.key === 'Escape') (e.stopPropagation(), closeFind());
  });
  const count = ({ matchesCount: m }: { matchesCount?: { current: number; total: number } }) => {
    if (m?.total) findInfo.textContent = `${m.current} / ${m.total}`;
  };
  eventBus.on('updatefindmatchescount', count);
  eventBus.on('updatefindcontrolstate', (e: { state: number; matchesCount?: { current: number; total: number } }) => {
    if (e.state === FindState.NOT_FOUND) findInfo.textContent = findInput.value.trim() ? L('Bulunamadı') : '';
    else count(e);
  });
  function openFind() {
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
  }
  function closeFind() {
    findBar.hidden = true;
    findInfo.textContent = '';
    eventBus.dispatch('findbarclose', { source: root });
    scroll.focus();
  }
  root.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      openFind();
    } else if (e.key === 'Escape' && !popup.hidden) hidePopup();
    else if (e.target === scroll && (e.key === 'Home' || e.key === 'End') && doc && (e.ctrlKey || e.metaKey)) viewer.currentPageNumber = e.key === 'Home' ? 1 : doc.numPages;
  });

  // ---------- Vurguların çizimi ----------

  /** Dikdörtgenleri sayfanın yüzdesi olarak yerleştirir (yakınlaştırma sırasında da yerinde kalır). */
  function boxes(view: PageView, rects: PdfRect[], cls: string) {
    const { width, height } = view.viewport;
    return rects.map(({ rect }) => {
      const [a, b] = view.viewport.convertToViewportPoint(rect[0], rect[1]);
      const [c, d] = view.viewport.convertToViewportPoint(rect[2], rect[3]);
      const el = h('div', { className: cls });
      el.style.left = `${(Math.min(a, c) / width) * 100}%`;
      el.style.top = `${(Math.min(b, d) / height) * 100}%`;
      el.style.width = `${(Math.abs(c - a) / width) * 100}%`;
      el.style.height = `${(Math.abs(d - b) / height) * 100}%`;
      return el;
    });
  }
  function drawMarks(n: number) {
    const view = pageView(n);
    if (!view?.div) return;
    view.div.querySelector('.pdfv-marks')?.remove();
    const list = marks.filter((m) => m.rects.some((r) => r.page === n));
    if (!list.length) return;
    const layer = h('div', { className: 'pdfv-marks' });
    for (const m of list) {
      const els = boxes(view, m.rects.filter((r) => r.page === n), 'pdfv-mark');
      for (const el of els) (el.dataset.id = m.id), (el.dataset.color = m.color);
      if (m.comment) els[0].classList.add('has-comment');
      layer.append(...els);
    }
    view.div.append(layer);
  }
  /** Bağlantıyla gidilen yeri kısa süre belirginleştirir. */
  function flash(rects: PdfRect[], tries = 20) {
    if (disposed) return;
    const pages = [...new Set(rects.map((r) => r.page))];
    const view = pageView(pages[0]);
    if (!view?.div.querySelector('canvas') && tries > 0) return void setTimeout(() => flash(rects, tries - 1), 100);
    for (const n of pages) {
      const v = pageView(n);
      if (!v) continue;
      const layer = h('div', { className: 'pdfv-flash' }, ...boxes(v, rects.filter((r) => r.page === n), 'pdfv-flash-box'));
      v.div.append(layer);
      setTimeout(() => layer.remove(), 2600);
    }
  }

  async function reloadMarks() {
    const next = await host.highlights(path).catch(() => marks);
    if (disposed) return;
    marks = next;
    if (!ready) return;
    for (let n = 1; n <= viewer.pagesCount; n++) if (pageView(n)?.div.querySelector('.pdfv-marks, .textLayer')) drawMarks(n);
    if (sideTab === 'marks') drawSide();
  }

  /** Noktanın altındaki vurgu (sonradan eklenen üstte sayılır). Metin seçilebilsin diye katman fareyi almaz. */
  function markAt(e: MouseEvent): PdfHighlight | null {
    const page = (e.target as Element).closest?.('.page');
    for (const el of [...(page?.querySelectorAll<HTMLElement>('.pdfv-mark') ?? [])].reverse()) {
      const r = el.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return marks.find((m) => m.id === el.dataset.id) ?? null;
    }
    return null;
  }
  scroll.addEventListener('mousemove', (e) => {
    const m = e.buttons ? null : markAt(e);
    scroll.classList.toggle('over-mark', !!m);
    const title = m ? (m.comment ? m.comment + '\n\n' : '') + L('Tıkla: nota git · Sağ tık: renk, yorum, sil') : '';
    if (scroll.title !== title) scroll.title = title;
  });
  scroll.addEventListener('click', (e) => {
    const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]');
    if (a && /^(https?|mailto):/i.test(a.getAttribute('href') ?? '')) {
      e.preventDefault();
      return host.openExternal(a.getAttribute('href')!);
    }
    if (a || !document.getSelection()?.isCollapsed) return;
    const m = markAt(e);
    if (m) host.openNote(path, m.id);
  });
  scroll.addEventListener('contextmenu', (e) => {
    const m = markAt(e);
    if (m) markMenu(e, m);
  });
  const run = (work: Promise<unknown>) => void work.then(reloadMarks, (err) => toast(message(err), 'error'));
  function markMenu(e: MouseEvent, m: PdfHighlight) {
    contextMenu(e, [
      { label: L('Nota git'), run: () => host.openNote(path, m.id) },
      { label: m.comment ? L('Yorumu düzenle') : L('Yorum ekle'), run: () => editComment(m) },
      { label: L('Bağlantıyı kopyala'), run: () => copyLink(m.page, m.rects) },
      null,
      ...HIGHLIGHT_COLORS.map((color) => ({ label: L`Renk: ${colorTitle(color)}` + (color === m.color ? ' ✓' : ''), run: () => run(host.update(path, m.id, { color })) })),
      null,
      { label: L('Vurguyu sil'), danger: true, run: () => run(host.remove(path, m.id)) },
    ]);
  }
  function copyLink(page: number, rects: PdfRect[]) {
    const link = host.link(path, formatTarget(page, rects), page);
    void navigator.clipboard.writeText(link).then(() => toast(L('Bağlantı kopyalandı')), (err) => toast(message(err), 'error'));
  }

  // ---------- Seçim ----------

  /** Seçimin metni ve PDF koordinatlarındaki yeri; bu görüntüleyicide seçim yoksa null. */
  function selection(): { quote: string; page: number; rects: PdfRect[]; box: DOMRect } | null {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!viewerEl.contains(range.commonAncestorContainer)) return null;
    const byPage = new Map<HTMLElement, DOMRect[]>();
    const walker = document.createTreeWalker(range.commonAncestorContainer.nodeType === Node.TEXT_NODE ? range.commonAncestorContainer.parentNode! : range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (!range.intersectsNode(node) || !node.parentElement?.closest('.textLayer')) continue;
      const part = document.createRange();
      part.setStart(node, node === range.startContainer ? range.startOffset : 0);
      part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
      if (part.collapsed || !part.toString().trim()) continue;
      const page = node.parentElement.closest<HTMLElement>('.page')!;
      byPage.set(page, [...(byPage.get(page) ?? []), ...part.getClientRects()]);
    }
    const rects: PdfRect[] = [];
    let box: DOMRect | null = null;
    for (const [pageEl, list] of byPage) {
      const n = Number(pageEl.dataset.pageNumber);
      const view = pageView(n);
      if (!view) continue;
      const base = pageEl.getBoundingClientRect();
      const [ox, oy] = [base.left + pageEl.clientLeft, base.top + pageEl.clientTop];
      for (const b of mergeBoxes(list)) {
        const [x1, y1] = view.viewport.convertToPdfPoint(b.left - ox, b.top - oy);
        const [x2, y2] = view.viewport.convertToPdfPoint(b.right - ox, b.bottom - oy);
        rects.push({ page: n, rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)] });
        box = new DOMRect(b.left, b.top, b.right - b.left, b.bottom - b.top);
      }
    }
    if (!rects.length || !box) return null;
    return { quote: pdfjs.normalizeUnicode(sel.toString()).replace(/\s+/g, ' ').trim(), page: rects[0].page, rects, box };
  }

  let pressed = false;
  const hidePopup = () => {
    popup.hidden = true;
    popup.replaceChildren();
  };
  /** Kutuyu verilen ekran konumunun altına (yer yoksa üstüne) koyar. */
  function placePopup(box: { left: number; top: number; bottom: number }) {
    popup.hidden = false;
    const area = main.getBoundingClientRect();
    const top = box.bottom - area.top + 8;
    popup.style.left = `${Math.max(8, Math.min(box.left - area.left, area.width - popup.offsetWidth - 8))}px`;
    popup.style.top = `${top + popup.offsetHeight > area.height - 8 ? Math.max(8, box.top - area.top - popup.offsetHeight - 8) : top}px`;
  }
  async function create(sel: NonNullable<ReturnType<typeof selection>>, color: string, comment = '') {
    try {
      await host.add(path, { color, comment, quote: sel.quote, page: sel.page, rects: sel.rects });
      document.getSelection()?.removeAllRanges();
      hidePopup();
      await reloadMarks();
    } catch (err) {
      toast(message(err), 'error');
    }
  }
  function commentForm(value: string, submit: (text: string) => void) {
    const area = h('textarea', { value, rows: 3, placeholder: L('Yorum…'), ariaLabel: L('Yorum') });
    const ok = h('button', { type: 'button', className: 'go', onclick: () => submit(area.value.trim()) }, L('Kaydet'));
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(area.value.trim());
      if (e.key === 'Escape') (hidePopup(), scroll.focus());
    });
    popup.replaceChildren(h('div', { className: 'pdfv-comment' }, area, h('div', { className: 'pdfv-row' }, h('span', { className: 'hint' }, L('Ctrl+Enter: kaydet')), h('button', { type: 'button', onclick: hidePopup }, L('Vazgeç')), ok)));
    popup.hidden = false;
    area.focus({ preventScroll: true });
  }
  function editComment(m: PdfHighlight) {
    commentForm(m.comment, (comment) => (hidePopup(), run(host.update(path, m.id, { comment }))));
    const el = viewerEl.querySelector(`.pdfv-mark[data-id="${CSS.escape(m.id)}"]`);
    placePopup(el?.getBoundingClientRect() ?? main.getBoundingClientRect());
  }
  function showPopup() {
    if (disposed || popup.contains(document.activeElement)) return;
    const sel = selection();
    if (!sel || !sel.quote) return hidePopup();
    const button = (label: string, act: () => void) => h('button', { type: 'button', onclick: act }, label);
    popup.replaceChildren(
      h(
        'div',
        { className: 'pdfv-row' },
        ...HIGHLIGHT_COLORS.map((color) =>
          h('button', { type: 'button', className: 'pdfv-swatch', dataset: { color }, title: L`Vurgula: ${colorTitle(color)}`, ariaLabel: L`Vurgula: ${colorTitle(color)}`, onclick: () => void create(sel, color) }),
        ),
        button(L('Yorumla'), () => {
          commentForm('', (comment) => void create(sel, HIGHLIGHT_COLORS[0], comment));
          placePopup(sel.box);
        }),
        button(L('Seçimin bağlantısını kopyala'), () => (copyLink(sel.page, sel.rects), hidePopup())),
      ),
    );
    placePopup(sel.box);
  }
  // Düğmeye basınca metin seçimi kalkmasın.
  popup.addEventListener('mousedown', (e) => !(e.target instanceof HTMLTextAreaElement) && e.preventDefault());
  scroll.addEventListener('pointerdown', () => ((pressed = true), hidePopup()), { signal });
  const showSoon = debounce(() => !pressed && showPopup(), 120);
  window.addEventListener('pointerup', () => ((pressed = false), showSoon()), { signal });
  window.addEventListener('pointercancel', () => (pressed = false), { signal }); // Dokunmatikte seçim tutamaçları
  document.addEventListener('selectionchange', () => showSoon(), { signal });
  scroll.addEventListener('scroll', () => !popup.contains(document.activeElement) && hidePopup(), { signal, passive: true });

  // ---------- Kenar paneli ----------

  let thumbs: IntersectionObserver | null = null;
  function drawSide() {
    thumbs?.disconnect();
    if (side.hidden || !doc) return;
    const tab = (id: typeof sideTab, label: string) =>
      h('button', { type: 'button', className: id === sideTab ? 'active' : '', onclick: () => ((sideTab = id), drawSide()) }, label);
    sideTabs.replaceChildren(tab('pages', L('Sayfalar')), tab('outline', L('İçindekiler')), tab('marks', L('Vurgular') + (marks.length ? ` (${marks.length})` : '')));
    if (sideTab === 'pages') drawThumbs(doc);
    else if (sideTab === 'outline') void drawOutline(doc);
    else drawMarkList();
  }
  const none = (text: string) => sideBody.replaceChildren(h('div', { className: 'pdfv-none' }, text));

  function drawThumbs(d: pdfjs.PDFDocumentProxy) {
    thumbs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          thumbs?.unobserve(e.target);
          void drawThumb(d, e.target as HTMLElement).catch(() => {});
        }
      },
      { root: sideBody, rootMargin: '300px' },
    );
    const items = Array.from({ length: d.numPages }, (_x, i) => {
      const vp = pageView(i + 1)?.viewport ?? { width: 1, height: 1.414 };
      const canvas = h('span', { className: 'pdfv-thumb-page' });
      canvas.style.aspectRatio = `${vp.width} / ${vp.height}`;
      return h('button', { type: 'button', className: 'pdfv-thumb', title: L`Sayfa ${i + 1}`, dataset: { page: String(i + 1) }, onclick: () => (viewer.currentPageNumber = i + 1) }, canvas, h('span', {}, String(i + 1)));
    });
    sideBody.replaceChildren(...items);
    for (const el of items) thumbs.observe(el);
    syncBar();
  }
  async function drawThumb(d: pdfjs.PDFDocumentProxy, el: HTMLElement) {
    const page = await d.getPage(Number(el.dataset.page));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (132 * Math.min(2, devicePixelRatio)) / base.width });
    const canvas = h('canvas', { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
    await page.render({ canvas, viewport }).promise;
    if (!disposed) (el.firstElementChild as HTMLElement).replaceChildren(canvas);
  }

  type OutlineItem = Awaited<ReturnType<pdfjs.PDFDocumentProxy['getOutline']>>[number];
  async function drawOutline(d: pdfjs.PDFDocumentProxy) {
    const outline = await d.getOutline().catch(() => null);
    if (disposed || sideTab !== 'outline') return;
    if (!outline?.length) return none(L('Bu PDF\'in içindekiler listesi yok.'));
    const build = (items: OutlineItem[], depth: number): HTMLElement[] =>
      items.flatMap((it) => {
        const row = h('button', { type: 'button', className: 'pdfv-outline', title: it.title, onclick: () => (it.url ? host.openExternal(it.url) : it.dest && void links.goToDestination(it.dest)) }, it.title);
        row.style.paddingLeft = `${10 + depth * 14}px`;
        return [row, ...(depth < 8 && it.items?.length ? build(it.items, depth + 1) : [])];
      });
    sideBody.replaceChildren(...build(outline, 0));
  }

  function drawMarkList() {
    if (!marks.length) return none(L('Henüz vurgu yok. Metin seçince çıkan renklerden birine tıkla.'));
    sideBody.replaceChildren(
      ...marks.map((m) => {
        const more = iconBtn('more', L('Nota git, renk, yorum, sil'), () => {});
        more.onclick = (e) => (e.stopPropagation(), markMenu(e, m));
        const open = h(
          'button',
          { type: 'button', className: 'pdfv-mark-open', title: L('PDF\'te göster'), onclick: () => show(m.page, m.rects) },
          h('span', { className: 'pdfv-mark-page' }, L`Sayfa ${m.page}`),
          h('span', { className: 'pdfv-mark-quote' }, m.quote === NO_QUOTE ? L('(metin yok)') : m.quote),
          m.comment ? h('span', { className: 'pdfv-mark-comment' }, m.comment) : null,
        );
        return h('div', { className: 'pdfv-mark-item', dataset: { color: m.color }, oncontextmenu: (e: MouseEvent) => markMenu(e, m) }, open, more);
      }),
    );
  }

  // ---------- Dışarıya ----------

  function show(page: number, rects: PdfRect[]) {
    const first = rects.find((r) => r.page === page) ?? rects[0];
    if (!first) return void (viewer.currentPageNumber = page);
    // Hedef satırın üstünde biraz bağlam kalsın.
    scrollTo(first.page, null, first.rect[3] + 90 / viewer.currentScale);
    flash(rects);
  }
  function goto(next: string) {
    if (!ready || !doc) return void (wanted = next);
    const target = parseTarget(next);
    if (!target) return;
    if (target.page > doc.numPages) return toast(L`Bu PDF ${doc.numPages} sayfa.`);
    show(target.page, target.rects);
  }

  void reloadMarks();
  void load();

  return {
    goto,
    reloadMarks,
    focus: () => scroll.focus({ preventScroll: true }),
    destroy() {
      disposed = true;
      abort.abort();
      resize.disconnect();
      thumbs?.disconnect();
      bar.replaceChildren();
      root.remove();
      viewer.setDocument(null as never);
      links.setDocument(null as never);
      void Promise.resolve(task?.destroy())
        .catch(() => {})
        .finally(() => {
          pdfWorker.destroy();
          worker.terminate();
        });
    },
  };
}
export type PdfView = ReturnType<typeof openPdf>;
