// Sayfa önizleme: fare bir iç bağlantının üzerinde beklerse hedef not küçük bir kartta gösterilir.
import { L } from './i18n';
import { icon } from './icons';
import './styles/hover.css';
import { h, isModalOpen } from './ui';

export interface HoverHost {
  /** Bağlantının içinde bulunduğu not (göreli bağlantıları çözmek için). */
  from(el: HTMLElement): string;
  /** Hedef notu (ya da bölümü/bloğu) işler; önizleme gösterilmeyecekse null. */
  load(raw: string, from: string): Promise<{ title: string; path: string; html: string } | null>;
  /** İşlenmiş gövdedeki gömmeleri, diyagramları ve eklenti bloklarını doldurur. */
  fill(body: HTMLElement, path: string): unknown;
  /** Kart içindeki tıklamalar uygulamanın geri kalanındaki gibi yönlendirilir. */
  onClick(e: MouseEvent): void;
}

const SHOW_DELAY = 350;
const HIDE_DELAY = 220;
const MAX_HEIGHT = 360;
const MARGIN = 8;
const GAP = 6;

/** Markdown bağlantısı bir nota gidiyorsa wikilink hedefi olarak döndürür; web adresleri için null. */
function noteHref(href: string | null | undefined): string | null {
  if (!href || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {}
  return decoded.replace(/\.md(?=#|$)/i, '');
}

/** Fare altındaki iç bağlantı: okuma görünümü, canlı önizleme ve kaynak kipindeki `[[...]]`. */
function linkAt(target: EventTarget | null): { el: HTMLElement; raw: string } | null {
  if (!(target instanceof Element)) return null;
  const found = (el: HTMLElement, raw: string | null | undefined) => (raw ? { el, raw } : null);
  const live = target.closest<HTMLElement>('.cm-live-link');
  if (live) return found(live, live.dataset.wiki ?? noteHref(live.dataset.href));
  const a = target.closest<HTMLAnchorElement>('a');
  if (a) {
    if (a.classList.contains('wikilink')) return a.classList.contains('missing') ? null : found(a, a.dataset.target);
    return a.closest('.markdown') ? found(a, noteHref(a.getAttribute('href'))) : null;
  }
  const source = target.closest<HTMLElement>('.cm-wikilink:not(.cm-wikilink-missing)');
  const m = source && /^!?\[\[([^\]\n]+)\]\]$/.exec(source.textContent ?? '');
  // Tablo hücrelerinde takma ad ayracı `\|` olarak yazılır.
  return m ? found(source, m[1].replace(/\\\|/g, '|')) : null;
}

export function setupHover(host: HoverHost) {
  let card: HTMLElement | null = null;
  /** Açık kartın bağlantısı. */
  let anchor: HTMLElement | null = null;
  /** Bekleme süresi dolmamış ya da içeriği henüz yüklenen bağlantı. */
  let pending: HTMLElement | null = null;
  let showTimer = 0;
  let hideTimer = 0;
  /** Her yeni istekte artar; geç gelen yüklemeler atılır. */
  let token = 0;
  let pressedInCard = false;
  let mouse = { x: 0, y: 0 };

  const cancelPending = () => {
    clearTimeout(showTimer);
    pending = null;
    token++;
  };
  const close = () => {
    clearTimeout(hideTimer);
    card?.remove();
    card = anchor = null;
    pressedInCard = false;
  };
  const dismiss = () => {
    cancelPending();
    close();
  };
  const scheduleClose = () => {
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(close, HIDE_DELAY);
  };

  /** Kartı bağlantının altına, yer yoksa üstüne yerleştirir; pencerenin dışına taşırmaz. */
  function place(el: HTMLElement, link: HTMLElement) {
    // Satır sonunda bölünen bağlantıda farenin durduğu parça esas alınır.
    const rect =
      [...link.getClientRects()].find(
        (r) => mouse.x >= r.left - 2 && mouse.x <= r.right + 2 && mouse.y >= r.top - 2 && mouse.y <= r.bottom + 2,
      ) ?? link.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - GAP - MARGIN;
    const above = rect.top - GAP - MARGIN;
    const up = below < 240 && above > below;
    const width = Math.min(420, window.innerWidth - 2 * MARGIN);
    el.classList.toggle('above', up);
    el.style.width = `${width}px`;
    el.style.maxHeight = `${Math.max(120, Math.min(MAX_HEIGHT, up ? above : below))}px`;
    el.style.left = `${Math.max(MARGIN, Math.min(rect.left - 10, window.innerWidth - width - MARGIN))}px`;
    // Üstte açılan kart alttan sabitlenir: içerik (gömmeler, diyagramlar) sonradan büyüse de bağlantıyı örtmez.
    if (up) el.style.bottom = `${window.innerHeight - rect.top + GAP}px`;
    else el.style.top = `${rect.bottom + GAP}px`;
  }

  const lockTasks = (root: HTMLElement) => {
    for (const box of root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) box.disabled = true;
  };

  async function show(link: HTMLElement, raw: string) {
    const mine = ++token;
    const stale = () => mine !== token || !link.isConnected || isModalOpen();
    if (stale() || !link.matches(':hover')) return void (pending = null);
    const from = host.from(link);
    const data = await host.load(raw, from).catch(() => null);
    if (mine !== token) return; // Fare bu arada başka yere gitti.
    pending = null;
    if (!data || stale()) return;
    close();

    const title = h('a', { className: 'wikilink', title: L('Notu aç'), dataset: { target: raw } }, data.title);
    const head = h('div', { className: 'hover-head', dataset: { path: from } }, icon('file-plus', 13), title);
    const body = h('div', { className: 'hover-body markdown', dataset: { path: data.path } });
    body.innerHTML = data.html;
    if (!body.childElementCount && !body.textContent?.trim()) {
      body.replaceChildren(h('p', { className: 'hover-empty' }, L('Bu not boş.')));
    }
    lockTasks(body);
    const el = h('div', { className: 'hover-card' }, head, body);
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      host.onClick(e);
      if (target.closest('a, .tag')) dismiss();
    });
    // Kart, bağlantının bulunduğu bölmeyi hatırlar: içindeki tıklamalar da o bölmede açılır.
    const pane = link.closest<HTMLElement>('[data-pane]')?.dataset.pane;
    if (pane) el.dataset.pane = pane;
    document.body.append(el);
    place(el, link);
    card = el;
    anchor = link;
    try {
      await host.fill(body, data.path);
    } catch {}
    if (card === el) lockTasks(body);
  }

  document.addEventListener('mousemove', (e) => (mouse = { x: e.clientX, y: e.clientY }), { passive: true });

  document.addEventListener('mouseover', (e) => {
    if (card?.contains(e.target as Node)) {
      // Kartın içi: açık kalır. İç içe önizleme yok.
      clearTimeout(hideTimer);
      cancelPending();
      return;
    }
    // Düğme basılıyken (metin seçimi, sürükleme) önizleme açılmaz.
    const link = e.buttons ? null : linkAt(e.target);
    if (!link) {
      cancelPending();
      if (card && !pressedInCard) scheduleClose();
      return;
    }
    if (link.el === anchor) {
      clearTimeout(hideTimer);
      cancelPending();
      return;
    }
    if (link.el === pending) return;
    cancelPending();
    if (card) scheduleClose();
    pending = link.el;
    showTimer = window.setTimeout(() => void show(link.el, link.raw), SHOW_DELAY);
  });

  document.documentElement.addEventListener('mouseleave', () => {
    cancelPending();
    if (card && !pressedInCard) scheduleClose();
  });

  document.addEventListener(
    'mousedown',
    (e) => {
      if (card?.contains(e.target as Node)) pressedInCard = true;
      else dismiss();
    },
    true,
  );
  // Kart içinde başlayan seçim/kaydırma çubuğu sürüklemesi dışarıda biterse kart o zaman kapanır.
  document.addEventListener(
    'mouseup',
    () => {
      if (!pressedInCard) return;
      pressedInCard = false;
      if (card && !card.matches(':hover') && !anchor?.matches(':hover')) scheduleClose();
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (!card && !pending) return;
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; // Ctrl/Alt ile tıklama için.
      // Karttan seçilen metin kopyalanabilsin.
      if (card && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') return;
      dismiss();
    },
    true,
  );

  document.addEventListener(
    'scroll',
    (e) => {
      if ((card || pending) && !(e.target instanceof Node && card?.contains(e.target))) dismiss();
    },
    true,
  );
  window.addEventListener('blur', dismiss);
  window.addEventListener('resize', dismiss);
}
