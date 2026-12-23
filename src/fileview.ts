// Ek dosyalar (görsel, ses, video, PDF): gömme öğeleri ve sekmede açılan görüntüleyici.
import { L } from './i18n';
import { basename } from '../shared/links.js';
import { mediaKind, parseEmbedSize, pdfPage } from '../shared/media.js';
import type { PdfView, PdfViewHost } from './pdfview';
import { vaultUrl } from './preview';
import './styles/media.css';

/**
 * Nota gömülen PDF'ler Chromium'un yerleşik görüntüleyicisiyle (<iframe>) gösterilir; sekmede açılanlar için
 * vurgulama yapılabilen src/pdfview.ts kullanılır (PDF.js; ilk PDF açılınca yüklenir). Yerleşik görüntüleyici
 * çalışmıyorsa `false` yap: PDF'ler "Aç" düğmeli bir kart olur ve sistemdeki uygulamayla açılır.
 */
const PDF_INLINE = true;

const pdfInline = () => PDF_INLINE && (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false;

export interface MediaOptions {
  /** PDF sayfası (1'den başlar). */
  page?: number | null;
  width?: number | null;
  height?: number | null;
  /** Sekme görüntüleyicisi: PDF'in üstündeki ad/“Aç” çubuğu çizilmez, boyut kabı doldurur. */
  bare?: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') => {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
};

/** Dosyayı sistemdeki varsayılan uygulamayla açan düğme. */
function openButton(path: string, label = L('Aç')) {
  const btn = el('button', 'media-open', label);
  btn.type = 'button';
  btn.title = L('Sistemdeki varsayılan uygulamayla aç');
  btn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    void window.api.openFile(path);
  };
  return btn;
}

/** Yerinde gösterilemeyen dosya için ad + "Aç" düğmesi. */
export function mediaCard(path: string, note = ''): HTMLElement {
  const card = el('span', 'media-card');
  card.dataset.path = path;
  card.dataset.kind = mediaKind(path) ?? 'file';
  card.append(el('span', 'media-name', basename(path)));
  if (note) card.append(el('span', 'media-note', note));
  card.append(openButton(path));
  return card;
}

const px = (n: number | null | undefined) => (n ? `${n}px` : '');

/**
 * Dosya türüne göre gösterim öğesi: <img>, <audio controls>, <video controls> ya da PDF çerçevesi.
 * Oynatılamayan/yüklenemeyen dosya karta (mediaCard) dönüşür. Desteklenmeyen tür için null.
 */
export function mediaElement(path: string, opts: MediaOptions = {}): HTMLElement | null {
  const kind = mediaKind(path);
  const url = vaultUrl(path);
  const fail = (node: HTMLElement, note: string) =>
    node.addEventListener('error', () => node.replaceWith(mediaCard(path, note)), { once: true });
  if (kind === 'image') {
    const img = el('img', 'media-embed media-image');
    img.alt = basename(path);
    img.style.width = px(opts.width);
    img.style.height = px(opts.height);
    fail(img, L('Görsel yüklenemedi'));
    img.src = url;
    return img;
  }
  if (kind === 'audio' || kind === 'video') {
    const media = el(kind, `media-embed media-${kind}`);
    media.controls = true;
    media.preload = 'metadata';
    media.dataset.path = path;
    media.style.width = px(opts.width);
    if (kind === 'video') media.style.height = px(opts.height);
    fail(media, L('Bu dosya burada oynatılamıyor'));
    media.src = url;
    return media;
  }
  if (kind === 'pdf') {
    if (!pdfInline()) return mediaCard(path);
    const frame = el('iframe', 'media-pdf-frame');
    frame.title = basename(path);
    frame.src = url + (opts.page ? `#page=${opts.page}` : '');
    if (opts.bare) return frame;
    const box = el('span', 'media-embed media-pdf');
    box.dataset.path = path;
    box.style.width = px(opts.width);
    frame.style.height = px(opts.height);
    const bar = el('span', 'media-pdf-bar');
    bar.append(el('span', 'media-name', basename(path) + (opts.page ? L` — sayfa ${opts.page}` : '')), openButton(path));
    box.append(bar, frame);
    return box;
  }
  return null;
}

/** `![[dosya#page=3|400]]` parçalarından gömme seçenekleri. */
const embedOptions = (fragment: string, size: string): MediaOptions => ({ page: pdfPage(fragment), ...parseEmbedSize(size) });

/**
 * Canlı önizleme bileşeni için ses/video/PDF gömmesi. `key` aynı kaldıkça DOM yeniden kurulmaz
 * (oynatma kesilmez). Görseller ve desteklenmeyen dosyalar için null.
 */
export function mediaSpec(path: string | null, fragment: string, size: string): { key: string; dom(): HTMLElement } | null {
  const kind = path ? mediaKind(path) : null;
  if (!path || !kind || kind === 'image') return null;
  const opts = embedOptions(fragment, size);
  return {
    key: [path, opts.page ?? '', opts.width ?? '', opts.height ?? ''].join('|'),
    dom: () => mediaElement(path, opts)!,
  };
}

/** Okuma görünümü: işleyicinin bıraktığı `.media-slot` yer tutucularını gerçek öğelerle değiştirir. */
export function fillMedia(root: ParentNode) {
  for (const slot of root.querySelectorAll<HTMLElement>('.media-slot[data-media]')) {
    const node = mediaElement(slot.dataset.media!, embedOptions(slot.dataset.fragment ?? '', slot.dataset.size ?? ''));
    if (node) slot.replaceWith(node);
  }
}

/**
 * Ek dosya sekmeleri (görsel, ses, video, PDF) editörün üstünde bu görünümle açılır;
 * canvas görünümüyle aynı düzen: o sırada bölmenin editöründe not yoktur.
 */
export function createFileView(stage: HTMLElement, pdfHost: () => PdfViewHost) {
  const name = el('span', 'file-view-name');
  const tools = el('div', 'file-view-tools');
  const bar = el('div', 'file-view-bar');
  const body = el('div', 'file-view-body');
  // Her bölmenin kendi görüntüleyicisi vardır; `#file-view` kimliğini ilk bölmedekine main.ts verir.
  const root = el('div', 'file-view');
  root.hidden = true;
  root.append(bar, body);
  stage.append(root);

  let path: string | null = null;
  let pdf: PdfView | null = null;
  /** PDF modülü yüklenirken istenen yer (`page=3&rect=…`) ve odak. */
  let wanted = '';
  let wantFocus = false;

  function close() {
    pdf?.destroy();
    pdf = null;
    wanted = '';
    wantFocus = false;
    body.replaceChildren();
  }

  function draw() {
    if (!path) return;
    const shown = path;
    root.dataset.kind = mediaKind(path) ?? 'file';
    root.dataset.path = path;
    name.textContent = basename(path);
    tools.replaceChildren();
    bar.replaceChildren(tools, name, openButton(path, L('Sistemde aç')));
    if (mediaKind(path) === 'pdf') {
      void import('./pdfview').then(
        (m) => {
          if (path !== shown || pdf) return;
          pdf = m.openPdf(body, tools, shown, wanted, pdfHost());
          if (wantFocus) pdf.focus();
        },
        () => path === shown && body.replaceChildren(mediaCard(shown, L('PDF görüntüleyici yüklenemedi'))),
      );
      return;
    }
    const node = mediaElement(path, { bare: true }) ?? mediaCard(path);
    if (node instanceof HTMLImageElement) node.onclick = () => node.classList.toggle('zoomed');
    body.replaceChildren(node);
  }

  return {
    el: root,
    /** Açık dosyanın yolu; görünüm kapalıysa null. */
    path: () => path,
    /** Dosyayı gösterir; null ise görünümü kapatır (oynatma durur). Aynı dosya yeniden kurulmaz. */
    show(next: string | null) {
      if (!next || !mediaKind(next)) {
        path = null;
        root.hidden = true;
        delete root.dataset.path;
        close();
        return;
      }
      if (next === path && !root.hidden) return;
      close();
      path = next;
      root.hidden = false;
      draw();
    },
    /** Açık PDF'i bağlantının gösterdiği yere götürür: `page=3` ya da `page=3&rect=…` (shared/pdfnotes.js). */
    goto(fragment: string) {
      if (!path || !pdfPage(fragment) || mediaKind(path) !== 'pdf') return;
      if (pdf) pdf.goto(fragment);
      else wanted = fragment;
    },
    focus() {
      if (pdf) pdf.focus();
      else wantFocus = true;
    },
    /** Kasada değişen dosyalar: PDF'in kendisi değiştiyse yeniden açılır, not değiştiyse vurgular tazelenir. */
    vaultChanged(paths: string[]) {
      if (!path || !pdf) return;
      if (paths.includes(path)) {
        close();
        draw();
      } else if (paths.some((p) => p.endsWith('.md'))) void pdf.reloadMarks();
    },
  };
}
