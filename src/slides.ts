// Sunum kipi: etkin not `---` satırlarından slaytlara bölünüp (shared/slides.js) tam ekran gösterilir.
// Slaytlar 1280×720'lik sabit bir sahnede çizilir ve pencereye ölçeklenir; taşan içerik sığana dek küçültülür.
import { noteName } from '../shared/links.js';
import { fitScale, parseSlides, slideAt } from '../shared/slides.js';
import { actionToast, printRoot, settle } from './export';
import { L } from './i18n';
import { icon } from './icons';
import { openScreen } from './screen';
import './styles/slides.css';
import { h, toast } from './ui';

export interface SlidesHost {
  /** Etkin not; yoksa null. line: imlecin satırı. */
  note(): { path: string; text: string; line: number } | null;
  render(source: string, path: string): string;
  fill(root: HTMLElement, path: string): Promise<unknown>;
  onClick(e: MouseEvent): void;
}
interface Slide {
  md: string;
  notes: string;
  line: number;
}

const WIDTH = 1280;
const HEIGHT = 720;
const PAD_X = 80;
const PAD_Y = 56;
const STEPS_KEY = 'slides-steps';
const GLYPHS = {
  steps: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 5.5l1.2 1L7.5 4.5M4 11.5l1.2 1 2.3-2"/>',
  notes: '<path d="M5 4h14v12l-4 4H5z"/><path d="M8 9h8M8 13h5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
function glyph(name: keyof typeof GLYPHS) {
  const svg = icon('', 18);
  svg.innerHTML = GLYPHS[name];
  return svg;
}

/** Slaytı çizer. İçerik (gömmeler, diyagramlar, görseller) geldikçe `fit` yeniden çağrılmalıdır. */
function buildSlide(slide: Slide, path: string, host: SlidesHost) {
  const content = h('div', { className: 'slide-content markdown', dataset: { path } });
  content.innerHTML = host.render(slide.md, path);
  // Yalnız başlıktan (ve en çok bir paragraftan) oluşan slayt kapak gibi ortalanır.
  const kids = [...content.children];
  const cover = kids.length > 0 && kids.length <= 3 && /^H[1-6]$/.test(kids[0].tagName) && kids.every((k) => /^(H[1-6]|P)$/.test(k.tagName)) && !content.querySelector('img, .embed, .media-slot') && (content.textContent?.length ?? 0) < 220;
  const el = h('div', { className: 'slide' + (cover ? ' cover' : '') }, content);
  const fit = () => {
    if (!el.isConnected) return;
    const [w, ht] = [WIDTH - 2 * PAD_X, HEIGHT - 2 * PAD_Y];
    const apply = (k: number) => {
      content.style.width = `${w / k}px`;
      content.style.transform = `scale(${k})`;
    };
    const k = fitScale((k: number) => (apply(k), content.offsetHeight * k <= ht && content.scrollWidth <= w / k + 1));
    apply(k);
    content.style.top = `${PAD_Y + Math.max(0, (ht - content.offsetHeight * k) / 2)}px`;
  };
  const filling = host.fill(content, path);
  return { el, content, fit, filling };
}
type Built = ReturnType<typeof buildSlide>;

export function createSlides(host: SlidesHost) {
  function current(): { path: string; slides: Slide[]; line: number } | null {
    const note = host.note();
    if (!note) return toast(L('Önce bir not aç.')), null;
    const slides = parseSlides(note.text) as Slide[];
    if (!slides.length) return toast(L('Bu not boş; gösterilecek slayt yok.')), null;
    return { path: note.path, slides, line: note.line };
  }

  function present(fromCursor: boolean) {
    const doc = current();
    if (!doc) return;
    const { slides, path } = doc;
    const built = new Map<number, Built>();
    let at = fromCursor ? slideAt(slides, doc.line) : 0;
    let steps = localStorage.getItem(STEPS_KEY) === '1';
    /** Görünen madde sayısı (maddeler tek tek gösterilirken). */
    let shown = 0;
    const started = Date.now();

    const stage = h('div', { className: 'slide-stage' });
    const wrap = h('div', { className: 'slide-wrap' }, stage);
    const bar = h('div', { className: 'slide-progress' }, h('div', {}));
    const counter = h('span', { className: 'slide-counter' });
    const notesBody = h('div', { className: 'markdown', dataset: { path } });
    const clock = h('span', { className: 'slide-clock' });
    const notesEl = h('aside', { className: 'slide-notes', hidden: true }, h('div', { className: 'slide-notes-head' }, L('Konuşmacı notları'), clock), notesBody);
    const button = (el: SVGElement, title: string, run: () => void) => {
      const btn = h('button', { className: 'icon-btn', title, ariaLabel: title, onclick: () => (run(), screen.el.focus()) });
      btn.append(el);
      return btn;
    };

    const items = () => [...(built.get(at)?.content.querySelectorAll<HTMLElement>('li:not(.embed li, .footnotes li, .tableview li)') ?? [])];
    const drawSteps = () => items().forEach((li, i) => li.classList.toggle('step-hidden', steps && i >= shown));

    const scale = () => {
      const k = Math.min(wrap.clientWidth / WIDTH, wrap.clientHeight / HEIGHT);
      stage.style.transform = `translate(-50%, -50%) scale(${k})`;
    };
    const get = (i: number) => {
      let b = built.get(i);
      if (!b) built.set(i, (b = buildSlide(slides[i], path, host)));
      return b;
    };
    /** all: geriye gelindi, slaytın bütün maddeleri görünür. */
    function show(i: number, all = false) {
      at = Math.min(Math.max(i, 0), slides.length - 1);
      const b = get(at);
      stage.replaceChildren(b.el);
      b.fit();
      shown = all ? items().length : 0;
      drawSteps();
      const refit = () => built.get(at) === b && b.fit();
      void b.filling.then(refit, () => {});
      void document.fonts.ready.then(refit);
      for (const img of b.content.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', refit, { once: true });
      for (const d of b.content.querySelectorAll('details')) d.ontoggle = refit;
      counter.textContent = `${at + 1} / ${slides.length}`;
      (bar.firstElementChild as HTMLElement).style.width = `${((at + 1) / slides.length) * 100}%`;
      prev.disabled = at === 0;
      drawNotes();
      if (at + 1 < slides.length) requestIdleCallback(() => get(at + 1)); // Sıradaki slaytın diyagramları hazır olsun.
    }
    function drawNotes() {
      if (notesEl.hidden) return;
      const text = slides[at].notes;
      if (text) notesBody.innerHTML = host.render(text, path);
      else notesBody.replaceChildren(h('p', { className: 'muted' }, L('Bu slaytta not yok. Slayta “not: …” satırı ekleyebilirsin.')));
      tick();
    }
    const tick = () => {
      const s = Math.floor((Date.now() - started) / 1000);
      clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const next = () => {
      if (steps && shown < items().length) return shown++, drawSteps();
      if (at + 1 < slides.length) show(at + 1);
    };
    const back = () => {
      if (steps && shown > 0) return shown--, drawSteps();
      if (at > 0) show(at - 1, true);
    };
    const toggleSteps = () => {
      steps = !steps;
      localStorage.setItem(STEPS_KEY, steps ? '1' : '0');
      stepsBtn.classList.toggle('on', steps);
      shown = 0;
      drawSteps();
    };
    const toggleNotes = () => {
      notesEl.hidden = !notesEl.hidden;
      notesBtn.classList.toggle('on', !notesEl.hidden);
      drawNotes();
    };

    // Tam ekran: Esc'i tarayıcı kendi işler (tuş olayı gelmez); tam ekrandan çıkılınca sunum da kapanır.
    let full = false;
    const enter = () =>
      document.documentElement.requestFullscreen?.().then(
        () => (closed ? void document.exitFullscreen() : (full = true)),
        () => {}, // Desteklenmiyorsa pencere içinde sürer.
      );
    const toggleFull = () => {
      if (!document.fullscreenElement) return void enter();
      full = false;
      void document.exitFullscreen();
    };
    const fullChanged = () => {
      if (full && !document.fullscreenElement) screen.close();
    };

    let closed = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      screen.el.classList.remove('idle');
      clearTimeout(idle);
      idle = setTimeout(() => screen.el.classList.add('idle'), 2500);
    };
    const timer = setInterval(() => !notesEl.hidden && tick(), 1000);
    const sizes = new ResizeObserver(scale);

    const screen = openScreen(
      'slides-screen',
      L`Sunum: ${noteName(path)}`,
      (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        const onButton = !!(document.activeElement as HTMLElement | null)?.closest('button');
        if ((e.key === ' ' || e.key === 'Enter') && onButton) return false;
        switch (e.key) {
          case ' ':
            return e.shiftKey ? back() : next(), true;
          case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'Enter':
            return next(), true;
          case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace':
            return back(), true;
          case 'Home':
            return show(0), true;
          case 'End':
            return show(slides.length - 1), true;
        }
        const key = e.repeat ? '' : e.key.toLowerCase();
        if (key === 'n') return toggleNotes(), true;
        if (key === 'm') return toggleSteps(), true;
        if (key === 'f') return toggleFull(), true;
        return false;
      },
      () => {
        closed = true;
        clearInterval(timer);
        clearTimeout(idle);
        sizes.disconnect();
        document.removeEventListener('fullscreenchange', fullChanged);
        if (full && document.fullscreenElement) void document.exitFullscreen();
        full = false;
      },
    );
    const prev = button(icon('arrow-left', 18), L('Önceki (←)'), back);
    const stepsBtn = button(glyph('steps'), L('Maddeleri tek tek göster (M)'), toggleSteps);
    const notesBtn = button(glyph('notes'), L('Konuşmacı notları (N)'), toggleNotes);
    stepsBtn.classList.toggle('on', steps);
    const controls = h('div', { className: 'slide-controls' }, prev, counter, button(icon('arrow-right', 18), L('Sonraki (→ ya da Boşluk)'), next), stepsBtn, notesBtn, button(glyph('full'), L('Tam ekran (F)'), toggleFull), button(icon('x', 18), L('Sunumu bitir (Esc)'), () => screen.close()));

    // Boş yere tıklama ilerletir (sol dörtte bir: geri); bağlantı ve denetimler kendi işini yapar.
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const link = t.closest('a');
      if (link) {
        const href = link.getAttribute('href') ?? '';
        host.onClick(e);
        if (!/^(https?:|mailto:|#)/i.test(href)) screen.close(); // Kasa içi bağlantı: not arkada açılır.
        return;
      }
      if (t.closest('input')) return e.preventDefault();
      if (t.closest('button, video, audio, iframe, summary') || !getSelection()?.isCollapsed) return;
      if (e.clientX < wrap.getBoundingClientRect().left + wrap.clientWidth / 4) back();
      else next();
    });
    screen.el.addEventListener('mousemove', wake);
    screen.el.append(wrap, notesEl, bar, controls);
    document.addEventListener('fullscreenchange', fullChanged);
    sizes.observe(wrap);
    scale();
    show(at);
    wake();
    void enter();
  }

  /** Slaytları, her slayt bir sayfa olacak biçimde PDF'e yazar (açık renkli; konuşmacı notları çıkmaz). */
  async function exportPdf() {
    const doc = current();
    if (!doc) return;
    const root = printRoot();
    if (root.childElementCount) return; // Başka bir dışa aktarma sürüyor.
    root.classList.add('slides-print');
    try {
      const built = doc.slides.map((s) => buildSlide(s, doc.path, host));
      root.replaceChildren(...built.map((b) => b.el));
      await settle(root, Promise.all(built.map((b) => b.filling)));
      for (const b of built) b.fit();
      const file = await window.api.exportPdf(`${noteName(doc.path)} - sunum`, { slides: true });
      if (!file) return;
      actionToast(L`PDF kaydedildi: ${file.split(/[\\/]/).pop()}`, L('Aç'), async () => {
        const problem = await window.api.openExport();
        if (problem) toast(L`Açılamadı: ${problem}`, 'error');
      });
    } catch (err) {
      toast(L`PDF oluşturulamadı: ${String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
    } finally {
      root.replaceChildren();
      root.classList.remove('slides-print');
    }
  }

  return {
    commands: [
      { id: 'slides', label: L('Sunum: notu slayt olarak göster'), run: () => present(false) },
      { id: 'slides-here', label: L('Sunum: imlecin olduğu slayttan başlat'), run: () => present(true) },
      { id: 'slides-pdf', label: L('Sunum: slaytları PDF olarak dışa aktar'), run: () => exportPdf() },
    ],
  };
}
