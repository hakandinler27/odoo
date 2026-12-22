// Tablo görünümlerinde sürükleme. HTML5 sürükle-bırak dokunmatikte çalışmadığı ve yeniden çizimde koptuğu için
// işaretçi (pointer) olaylarıyla yapılır: farede birkaç piksel oynatınca, dokunmatikte uzun basınca başlar; Esc vazgeçer.
import { h } from './ui';

export interface Drag {
  /** İmlecin yanında taşınan kopya (yoksa sürüklenen öğe kendisi oynatılır). */
  ghost?: HTMLElement;
  move(x: number, y: number): void;
  drop(x: number, y: number): void;
  /** Bırakıldıktan ya da vazgeçildikten sonra her zaman çağrılır. */
  end?(): void;
}

const LONG_PRESS = 320;

/**
 * `el` üzerinde sürüklemeyi açar.
 * @param begin sürükleme gerçekten başlayınca çağrılır (basılan nokta); null dönerse sürükleme olmaz
 */
export function draggable(el: HTMLElement, begin: (x: number, y: number, target: HTMLElement) => Drag | null) {
  let active: Drag | null = null;
  // Dokunmatikte sürükleme sürerken sayfa kaymasın (edilgen olmayan dinleyici baştan kurulu olmalı).
  el.addEventListener('touchmove', (e) => active && e.cancelable && e.preventDefault(), { passive: false });
  el.addEventListener('dragstart', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || !e.isPrimary || target.closest('input, button, select, .tv-cell.editing')) return;
    e.stopPropagation(); // İç içe tutamaklarda (çubuk ucu / çubuk) yalnız içteki sürüklenir.
    const [x0, y0] = [e.clientX, e.clientY];
    const touch = e.pointerType !== 'mouse';
    let ghost: HTMLElement | null = null;
    let last: [number, number] = [x0, y0];
    let watch = 0;
    const start = () => {
      active = begin(x0, y0, target);
      if (!active) return stop();
      document.documentElement.classList.add('tv-dragging');
      window.getSelection()?.removeAllRanges();
      if (active.ghost) document.body.append((ghost = h('div', { className: 'tableview tv-ghost' }, active.ghost)));
      place(...last);
    };
    const place = (x: number, y: number) => {
      if (ghost) ghost.style.transform = `translate(${x + 10}px, ${y + 8}px)`;
      active?.move(x, y);
    };
    const timer = touch ? window.setTimeout(start, LONG_PRESS) : 0;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      last = [ev.clientX, ev.clientY];
      if (active) {
        ev.preventDefault();
        return place(...last);
      }
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0);
      if (touch ? far > 10 : !ev.buttons) stop(); // Uzun basmadan önce kaydırma başladı.
      else if (!touch && far > 4) start();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const drag = active;
      stop();
      if (!drag) return;
      swallowClick();
      drag.drop(ev.clientX, ev.clientY);
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === e.pointerId && stop();
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !active) return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
      swallowClick();
    };
    const menu = (ev: Event) => active && ev.preventDefault(); // Uzun basma menüsü
    const stop = () => {
      clearTimeout(timer);
      clearInterval(watch);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('contextmenu', menu, true);
      ghost?.remove();
      ghost = null;
      document.documentElement.classList.remove('tv-dragging');
      const drag = active;
      active = null;
      drag?.end?.();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('contextmenu', menu, true);
    // Dokunma olayları basılan öğeye bağlıdır: blok o sırada yeniden çizilirse bırakma hiç gelmez.
    if (touch) watch = window.setInterval(() => !el.isConnected && stop(), 400);
  });
}

/** Bırakmadan sonra gelen tıklama bağlantıyı açmasın. */
function swallowClick() {
  const stop = (e: Event) => (e.preventDefault(), e.stopPropagation());
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, true), 0);
}

/** Sürüklerken kenara yaklaşılan kutuyu kaydırır. Dönen işlev kaydırmayı durdurur. */
export function edgeScroller() {
  let raf = 0;
  let step: [HTMLElement, number, number][] = [];
  const tick = () => {
    for (const [el, dx, dy] of step) el.scrollBy(dx, dy);
    raf = step.length ? requestAnimationFrame(tick) : 0;
  };
  const speed = (at: number, from: number, to: number) => (at < from + 36 ? -10 : at > to - 36 ? 10 : 0);
  return {
    move(x: number, y: number, boxes: (HTMLElement | null | undefined)[]) {
      step = boxes.flatMap((el) => {
        if (!el?.isConnected) return [];
        const r = el.getBoundingClientRect();
        if (x < r.left - 20 || x > r.right + 20 || y < r.top || y > r.bottom) return [];
        const dx = el.scrollWidth > el.clientWidth ? speed(x, r.left, r.right) : 0;
        const dy = el.scrollHeight > el.clientHeight + 1 ? speed(y, r.top, r.bottom) : 0;
        return dx || dy ? [[el, dx, dy] as [HTMLElement, number, number]] : [];
      });
      if (step.length && !raf) raf = requestAnimationFrame(tick);
    },
    stop() {
      step = [];
    },
  };
}
