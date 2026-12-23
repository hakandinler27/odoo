// Dokunmatik kabuk: masaüstü arayüzünün üstüne, yalnız `html.mobile` altında çalışan küçük bir katman.
// src/main.ts'e dokunmaz; var olan düğmeleri (kimlikleriyle) tetikler ve kendi öğelerini ekler:
// çekmeceler (sol/sağ panel), sekme değiştirici, ⋮ menüsü, klavye üstü araç çubuğu, uzun basma menüsü.
import { L } from '../../shared/i18n.js';
import { h, isModalOpen } from '../ui';
import type { MobileBackend } from './api';
import { setupToolbar } from './toolbar';
import './mobile.css';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const root = document.documentElement;
const click = (selector: string) => document.querySelector<HTMLElement>(selector)?.click();

const ICONS: Record<string, string> = {
  more: '<circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/>',
};
function svg(name: string) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('width', '20');
  el.setAttribute('height', '20');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '1.8');
  el.classList.add('icon');
  el.innerHTML = ICONS[name];
  return el;
}

// ---------- Çekmeceler ----------

type Side = 'left' | 'right';
const drawerOpen = (side: Side) => root.classList.contains('m-' + side);
function setDrawer(side: Side | null) {
  root.classList.toggle('m-left', side === 'left');
  root.classList.toggle('m-right', side === 'right');
  if (side) (document.activeElement as HTMLElement | null)?.blur?.(); // Klavye çekmecenin üstünde kalmasın.
}

function setupDrawers() {
  document.addEventListener('defter:panel', (e) => setDrawer((e as CustomEvent<Side>).detail));
  const backdrop = h('div', { id: 'm-backdrop', onclick: () => setDrawer(null) });
  document.body.append(backdrop);

  // Başlıktaki panel düğmeleri masaüstünde paneli gizler/gösterir; mobilde çekmeceyi açar.
  document.addEventListener(
    'click',
    (e) => {
      const btn = (e.target as HTMLElement).closest?.('#toggle-left, #toggle-right');
      if (!btn) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const side: Side = btn.id === 'toggle-left' ? 'left' : 'right';
      setDrawer(drawerOpen(side) ? null : side);
    },
    true,
  );

  // Bir not açılınca (başlık değişince) ya da çekmecede bir hedefe dokununca çekmece kapanır.
  // Bölme başlıkları yeniden kurulabildiği için tek bir öğe değil, bütün başlıklar izlenir.
  const inTitle = (n: Node) => !!(n instanceof Element ? n : n.parentElement)?.closest('.note-title');
  const mainEl = document.querySelector('#app > main');
  if (mainEl)
    new MutationObserver((muts) => {
      if (muts.some((m) => inTitle(m.target) || [...m.addedNodes].some((n) => n instanceof Element && (n.matches('.pane-head, .leaf') || !!n.querySelector('.note-title')))))
        setDrawer(null);
    }).observe(mainEl, { childList: true, characterData: true, subtree: true });
  $('left')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.tree-row.file, .result, .bookmark-row, [data-path]')) setTimeout(() => setDrawer(null), 0);
  });
  $('right')?.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest('h3, button, input') && t.closest('.right-scroll section')) setTimeout(() => setDrawer(null), 0);
  });

  // Kenardan kaydırma: sol kenardan sağa → sol çekmece, sağ kenardan sola → sağ çekmece; ters yönde kapatır.
  // (Android'in hareketle gezinme kipi kenar kaydırmalarını kendine ayırabilir; başlıktaki düğmeler her zaman çalışır.)
  const EDGE = 28;
  let start: { x: number; y: number; edge: Side | null } | null = null;
  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1 || isModalOpen()) return void (start = null);
      const { clientX: x, clientY: y } = e.touches[0];
      start = { x, y, edge: x < EDGE ? 'left' : x > window.innerWidth - EDGE ? 'right' : null };
    },
    { passive: true },
  );
  document.addEventListener(
    'touchend',
    (e) => {
      const s = start;
      start = null;
      if (!s || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - s.x;
      const dy = e.changedTouches[0].clientY - s.y;
      if (Math.abs(dx) < 56 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
      if (drawerOpen('left')) return void (dx < 0 && setDrawer(null));
      if (drawerOpen('right')) return void (dx > 0 && setDrawer(null));
      if (s.edge === 'left' && dx > 0) setDrawer('left');
      else if (s.edge === 'right' && dx < 0) setDrawer('right');
    },
    { passive: true },
  );
}

// ---------- Alt sayfa (⋮ menüsü, sekmeler) ----------

let closeSheet: (() => void) | null = null;
function openSheet(title: string, build: (close: () => void) => (HTMLElement | null)[]) {
  closeSheet?.();
  const overlay = h('div', { className: 'm-sheet-overlay' });
  const close = () => {
    overlay.remove();
    if (closeSheet === close) closeSheet = null;
  };
  closeSheet = close;
  overlay.addEventListener('click', (e) => e.target === overlay && close());
  overlay.append(h('div', { className: 'm-sheet' }, h('div', { className: 'm-sheet-title' }, title), ...build(close)));
  document.body.append(overlay);
}

function moreSheet(backend: MobileBackend) {
  openSheet(L('Menü'), (close) => {
    const item = (label: string, run: () => unknown) => h('button', { className: 'm-item', onclick: () => (close(), void run()) }, label);
    const activeMode = document.querySelector<HTMLElement>('#mode-btns button.active')?.dataset.mode;
    const mode = (id: string, label: string) =>
      h('button', { className: id === activeMode ? 'active' : '', onclick: () => (close(), click(`#mode-btns [data-mode="${id}"]`)) }, label);
    return [
      h('div', { className: 'm-modes segmented' }, mode('live', L('Canlı')), mode('edit', L('Kaynak')), mode('preview', L('Oku'))),
      item(L('Komut paleti'), () => click('.empty-actions [data-cmd="palette"]')),
      item(L('Nota git (hızlı geçiş)'), () => click('#switch-btn')),
      item(L('Notlarda ara'), () => {
        setDrawer('left');
        click('#left .tabs [data-tab="search"]');
        setTimeout(() => $('search-input')?.focus(), 250);
      }),
      item(L('Yeni not'), () => click('#new-note')),
      item(L('Bugünün notu'), () => click('#daily')),
      item(L('Görevler'), () => {
        setDrawer('left');
        if ($('tasks-pane')?.hidden) click('#tasks-btn');
      }),
      item(L('Graf görünümü'), () => click('#graph-btn')),
      item(L('İleri'), () => click('#nav-fwd')),
      h('hr'),
      item(L('Şimdi eşitle'), () => click('#ghsync-btn')),
      item(L('Yenile (kasayı yeniden tara)'), () => backend.rescan()),
      item(L('Kasalar · zip içe / dışa aktar'), () => click('#vault-btn')),
      item(L('Ayarlar'), () => click('#settings-btn')),
      item(L('Açık / koyu tema'), () => click('#theme-btn')),
    ];
  });
}

function tabsSheet() {
  openSheet(L('Sekmeler'), (close) => {
    const tabs = [...document.querySelectorAll<HTMLElement>('#tabs .tab')];
    return [
      ...tabs.map((tab) => {
        const row = h(
          'div',
          { className: 'm-tab' + (tab.classList.contains('active') ? ' active' : ''), onclick: () => (close(), tab.click()) },
          h('span', { className: 'm-tab-title' }, tab.querySelector('.tab-title')?.textContent ?? ''),
          h('span', { className: 'm-tab-path' }, tab.title.includes('/') ? tab.title.slice(0, tab.title.lastIndexOf('/')) : ''),
        );
        row.append(
          h(
            'button',
            {
              className: 'm-tab-close',
              title: L('Sekmeyi kapat'),
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                tab.querySelector<HTMLElement>('.tab-close')?.click();
                setTimeout(tabsSheet, 80); // Liste yeniden çizilir.
              },
            },
            '×',
          ),
        );
        return row;
      }),
      h('button', { className: 'm-item', onclick: () => (close(), click('#tab-new')) }, L('+ Yeni sekme')),
    ];
  });
}

function setupTopbar(backend: MobileBackend) {
  const topbar = $('topbar');
  if (!topbar) return;
  const count = h('span', { className: 'm-tab-count' }, '1');
  const tabsBtn = h('button', { id: 'm-tabs-btn', className: 'icon-btn', title: L('Sekmeler'), onclick: tabsSheet }, count);
  const moreBtn = h('button', { id: 'm-more', className: 'icon-btn', title: L('Menü'), onclick: () => moreSheet(backend) });
  moreBtn.append(svg('more'));
  // Bölmeler (ve başlıkları) düzen geri yüklenirken yeniden kurulabilir: düğmeler her seferinde güncel
  // başlığa geri konur, sekme sayısı güncel sekme çubuğundan okunur.
  const update = () => {
    const bar = $('topbar');
    if (bar && moreBtn.parentElement !== bar) {
      const right = $('toggle-right');
      const before = right?.parentElement === bar ? right : null;
      bar.insertBefore(tabsBtn, before);
      bar.insertBefore(moreBtn, before);
    }
    const n = String($('tabs')?.childElementCount || 1);
    if (count.textContent !== n) count.textContent = n;
  };
  const mainEl = document.querySelector('#app > main');
  if (mainEl)
    new MutationObserver((muts) => {
      if (muts.some((m) => m.type === 'childList' && !(m.target as Element).closest?.('.cm-editor, .preview'))) update();
    }).observe(mainEl, { childList: true, subtree: true });
  update();
}

// ---------- Uzun basma = sağ tık ----------

function setupLongPress() {
  const HOLD = 480;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let origin: { x: number; y: number; target: EventTarget | null } | null = null;
  let firedAt = 0;
  const cancel = () => {
    clearTimeout(timer);
    origin = null;
  };
  const editable = (el: Element | null) => !!el?.closest('input, textarea, [contenteditable="true"], .cm-content');
  document.addEventListener(
    'touchstart',
    (e) => {
      cancel();
      firedAt = 0; // Yeni bir dokunuş: önceki uzun basmanın artık olayları bitmiştir.
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      // Metin alanlarında uzun basma sistemin metin seçimine bırakılır.
      if (editable(e.target as Element)) return;
      origin = { x: t.clientX, y: t.clientY, target: e.target };
      timer = setTimeout(() => {
        const o = origin;
        origin = null;
        if (!o || !(o.target instanceof Element) || !o.target.isConnected) return;
        firedAt = Date.now();
        o.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: o.x, clientY: o.y, button: 2, view: window }));
        navigator.vibrate?.(8);
      }, HOLD);
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches[0];
      if (origin && Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 10) cancel();
    },
    { passive: true },
  );
  document.addEventListener('touchend', cancel, { passive: true });
  document.addEventListener('touchcancel', cancel, { passive: true });

  // Uzun basmanın ardından (aynı dokunuş bitene kadar) tarayıcının kendi ürettiği olaylar menüyü ikinci kez
  // açmasın, hemen kapatmasın, parmak kalkınca da altındaki öğeye "tıklanmasın".
  const recent = () => Date.now() - firedAt < 700;
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!e.isTrusted) return;
      if (recent() || !editable(e.target as Element)) e.preventDefault();
      if (recent()) e.stopImmediatePropagation();
    },
    true,
  );
  for (const type of ['mousedown', 'mouseup', 'click'] as const) {
    window.addEventListener(
      type,
      (e) => {
        if (!recent() || (e.target as Element).closest?.('.ctx-menu')) return;
        e.stopImmediatePropagation();
        e.preventDefault();
      },
      true,
    );
  }
}

// ---------- Fare bekleyen görünümler için dokunma köprüleri ----------

/** Tek parmak → fare olayları (graf tuvali fareyle sürüklenir). */
function touchAsMouse(selector: string) {
  let active = false;
  const fire = (type: string, target: EventTarget, t: Touch) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY, button: 0, view: window }));
  document.addEventListener(
    'touchstart',
    (e) => {
      const el = (e.target as Element).closest?.(selector);
      if (!el || e.target !== el) return;
      e.preventDefault(); // Tarayıcının gecikmeli fare olayları ve sayfa kaydırması olmasın.
      if (e.touches.length === 1) {
        active = true;
        fire('mousedown', el, e.touches[0]);
      } else if (active) {
        active = false; // İkinci parmak: sürükleme biter, kıstırma başlar.
        fire('mouseup', window, e.touches[0]);
      }
    },
    { passive: false },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!active) return;
      e.preventDefault();
      fire('mousemove', (e.target as Element) ?? window, e.touches[0]);
    },
    { passive: false },
  );
  const end = (e: TouchEvent) => {
    if (!active) return;
    active = false;
    fire('mouseup', window, e.changedTouches[0]);
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}

/**
 * İki parmak → tekerlek olayları. Kıstırma, `zoom(oran)` kadar deltaY taşıyan bir tekerlek olayına;
 * `pan` verilirse iki parmakla kaydırma da deltaX/deltaY'ye çevrilir (canvas panosu tekerlekle kayar).
 */
function pinchAsWheel(selector: string, opts: { zoom: (ratio: number) => number; ctrl: boolean; pan: boolean }) {
  let last: { d: number; x: number; y: number; el: Element } | null = null;
  const measure = (e: TouchEvent, el: Element) => {
    const [a, b] = [e.touches[0], e.touches[1]];
    return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, el };
  };
  document.addEventListener(
    'touchstart',
    (e) => {
      const el = (e.target as Element).closest?.(selector);
      if (!el || e.touches.length !== 2) return void (last = null);
      e.preventDefault();
      // Tek parmakla başlamış bir sürükleme (seçim kutusu, kart taşıma) iptal edilir.
      window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
      last = measure(e, el);
    },
    { passive: false },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!last || e.touches.length !== 2) return;
      e.preventDefault();
      const now = measure(e, last.el);
      const wheel = (init: WheelEventInit) =>
        now.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: now.x, clientY: now.y, ...init }));
      if (opts.pan && (now.x !== last.x || now.y !== last.y)) wheel({ deltaX: last.x - now.x, deltaY: last.y - now.y });
      if (last.d > 0 && now.d > 0 && now.d !== last.d) wheel({ deltaY: opts.zoom(now.d / last.d), ctrlKey: opts.ctrl });
      last = now;
    },
    { passive: false },
  );
  const end = () => (last = null);
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}

// ---------- Görünür alan (ekran klavyesi) ----------

function setupViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  let full = 0;
  let width = 0;
  const apply = () => {
    // Ekran dönünce "klavyesiz yükseklik" yeniden ölçülür.
    if (Math.abs(vv.width - width) > 1) [width, full] = [vv.width, 0];
    full = Math.max(full, vv.height);
    root.style.setProperty('--m-vh', vv.height + 'px');
    root.classList.toggle('m-kb', vv.height < full - 120);
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0); // Klavye açılırken sayfa kaymasın; yerleşim zaten küçüldü.
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  apply();
}

// ---------- Geri tuşu ----------

/** Android geri tuşu: açık olan en üstteki şeyi kapatır; hiçbir şey yoksa notlar arasında geri gider. */
function handleBack(): boolean {
  if (closeSheet) return closeSheet(), true;
  const menu = document.querySelector('.ctx-menu');
  if (menu) return menu.remove(), true;
  const overlay = document.querySelector('#modal-root > .overlay:last-child');
  if (overlay) return overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true;
  if (drawerOpen('left') || drawerOpen('right')) return setDrawer(null), true;
  const graphClose = $('graph-close');
  if (graphClose && !$('graph')?.hidden) return graphClose.click(), true;
  const back = $<HTMLButtonElement>('nav-back');
  if (back && !back.disabled) return back.click(), true;
  return false;
}

/** Kabuğu kurar. `src/main.ts` yüklendikten (DOM olayları bağlandıktan) sonra çağrılır. */
export function setupShell(backend: MobileBackend) {
  setupViewport();
  setupDrawers();
  setupTopbar(backend);
  setupLongPress();
  const main = document.querySelector<HTMLElement>('#app > main');
  if (main) setupToolbar(main, $('statusbar'));

  // Üzerine gelince önizleme dokunmatik ekranda anlamsız: dokunmanın ürettiği fare olayı karta dönüşmesin.
  window.addEventListener('mouseover', (e) => e.stopPropagation(), true);

  // Yan bölme ve ek pencere telefonda yok: sağ tık menülerinden bu satırlar çıkarılır.
  const HIDDEN = new Set([L('Yan bölmede aç'), L('Yeni pencerede aç'), L('Sağa böl'), L('Aşağı böl')]);
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (!(n instanceof HTMLElement) || !n.classList.contains('ctx-menu')) continue;
      for (const item of [...n.children]) if (HIDDEN.has(item.textContent ?? '')) item.remove();
    }
  }).observe(document.body, { childList: true });

  touchAsMouse('#graph canvas');
  pinchAsWheel('#graph canvas', { zoom: (r) => -Math.log(r) / 0.0015, ctrl: false, pan: false });
  pinchAsWheel('.canvas-viewport', { zoom: (r) => -Math.log(r) / 0.01, ctrl: true, pan: true });

  // Dosya izleyici yok: uygulamaya dönünce kasa yeniden taranır; arka plana giderken kaydedilir
  // (src/main.ts pencere odağı kaybolunca kaydeder).
  // Ardından GitHub eşitlemesi haberdar edilir (src/ghsync.ts).
  backend.platform.onResume(() => void backend.rescan().catch(() => {}).then(() => document.dispatchEvent(new Event('defter:resume'))));
  backend.platform.onPause(() => {
    window.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('defter:pause'));
  });
  backend.platform.onBack?.(handleBack);
}
