// İki notu yan yana, farkları vurgulayarak karşılaştırma penceresi.
import { L } from './i18n';
import './styles/compare.css';
import { diffTexts } from '../shared/diff.js';
import { h, openModal, quickPick, toast } from './ui';

export interface CompareHost {
  /** Kasadaki notlar (yol listesi). */
  notes(): string[];
  /** Kaydedilmemiş değişiklikler diske yazılır, sonra not okunur. */
  read(path: string): Promise<string>;
  open(path: string, newTab: boolean): void;
}

const CONTEXT = 2; // "Yalnız farklar"da her farkın çevresinde gösterilen aynı satır sayısı
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

function pick(host: CompareHost, placeholder: string, except?: string): Promise<string | null> {
  const items = host
    .notes()
    .filter((p) => p !== except)
    .map((p) => ({ label: nameOf(p), detail: dirOf(p), value: p }))
    .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
  return quickPick(placeholder, items, { create: false }).then((res) => (res && 'value' in res ? res.value : null));
}

/** Satır metnini, işaretli aralıkları <mark> içine alarak yazar. */
function fillText(cell: HTMLElement, text: string | null, marks?: [number, number][]) {
  if (text == null) return;
  let at = 0;
  for (const [from, to] of marks ?? []) {
    if (from > at) cell.append(text.slice(at, from));
    cell.append(h('mark', {}, text.slice(from, to)));
    at = to;
  }
  cell.append(text.slice(at));
}

/** left verilmezse önce o, sonra karşılaştırılacak not sorulur. */
export async function compareNotes(host: CompareHost, left?: string | null, right?: string | null) {
  if (host.notes().length < 2) return toast(L('Karşılaştırmak için en az iki not gerekir.'));
  left ??= await pick(host, L('Karşılaştırılacak ilk not…'));
  if (!left) return;
  right ??= await pick(host, L`“${nameOf(left)}” şununla karşılaştırılsın…`, left);
  if (!right) return;
  let a: string = left;
  let b: string = right;
  let onlyDiff = false;

  openModal(
    (close) => {
      const head = h('div', { className: 'cmp-head' });
      const summary = h('div', { className: 'cmp-summary' });
      const body = h('div', { className: 'cmp-body', tabIndex: 0 });
      const prev = h('button', { className: 'cmp-prev', title: L('Önceki fark (Shift+F7)') }, L('↑ Önceki'));
      const next = h('button', { className: 'cmp-next', title: L('Sonraki fark (F7)') }, L('↓ Sonraki'));
      const only = h('input', { type: 'checkbox' });
      let blocks: HTMLElement[] = [];
      let at = -1;

      const go = (step: number) => {
        if (!blocks.length) return;
        at = (at + step + blocks.length) % blocks.length;
        body.querySelectorAll('.cmp-row.current').forEach((el) => el.classList.remove('current'));
        blocks[at].classList.add('current');
        blocks[at].scrollIntoView({ block: 'center' });
      };
      prev.onclick = () => go(-1);
      next.onclick = () => go(1);
      only.onchange = () => {
        onlyDiff = only.checked;
        void draw();
      };

      const side = (path: string, which: 'left' | 'right') =>
        h(
          'div',
          { className: `cmp-side cmp-${which}` },
          h('span', { className: 'cmp-name', title: path }, nameOf(path)),
          dirOf(path) ? h('span', { className: 'cmp-dir' }, dirOf(path)) : null,
          h(
            'button',
            {
              className: 'cmp-change',
              title: L('Başka bir not seç'),
              onclick: async () => {
                const other = which === 'left' ? b : a;
                const chosen = await pick(host, L('Not seç…'), other);
                if (!chosen) return;
                if (which === 'left') a = chosen;
                else b = chosen;
                void draw();
              },
            },
            L('değiştir'),
          ),
          h(
            'button',
            {
              className: 'cmp-open',
              title: L('Notu aç (Ctrl: yeni sekme)'),
              onclick: (e: MouseEvent) => {
                close();
                host.open(path, e.ctrlKey || e.metaKey);
              },
            },
            L('aç'),
          ),
        );

      async function draw() {
        head.replaceChildren(
          side(a, 'left'),
          h(
            'button',
            {
              className: 'cmp-swap',
              title: L('Yer değiştir'),
              onclick: () => {
                [a, b] = [b, a];
                void draw();
              },
            },
            '⇄',
          ),
          side(b, 'right'),
        );
        let texts: [string, string];
        try {
          texts = await Promise.all([host.read(a), host.read(b)]);
        } catch (err) {
          body.replaceChildren(h('div', { className: 'cmp-empty' }, L`Not okunamadı: ${err instanceof Error ? err.message : String(err)}`));
          return;
        }
        const d = diffTexts(texts[0], texts[1]);
        summary.replaceChildren(
          ...(d.identical
            ? [h('span', { className: 'cmp-same' }, L('İki not aynı.'))]
            : [
                h('span', { className: 'cmp-count add', title: L('Yalnız sağdaki notta olan satırlar') }, `+${d.added}`),
                h('span', { className: 'cmp-count del', title: L('Yalnız soldaki notta olan satırlar') }, `−${d.removed}`),
                h('span', { className: 'cmp-count change', title: L('Değişen satırlar') }, `~${d.changed}`),
              ]),
        );
        prev.disabled = next.disabled = d.identical;

        // "Yalnız farklar": farklardan uzak aynı satırlar tek bir ara satıra toplanır.
        const keep = d.rows.map((r) => r.type !== 'eq');
        if (onlyDiff) {
          const near = keep.slice();
          keep.forEach((k, i) => {
            if (!k) return;
            for (let j = Math.max(0, i - CONTEXT); j <= Math.min(keep.length - 1, i + CONTEXT); j++) near[j] = true;
          });
          near.forEach((v, i) => (keep[i] = v));
        } else keep.fill(true);

        const frag = document.createDocumentFragment();
        blocks = [];
        at = -1;
        let skipped = 0;
        let inBlock = false;
        const flush = () => {
          if (skipped) frag.append(h('div', { className: 'cmp-gap' }, L`${skipped} aynı satır`));
          skipped = 0;
        };
        d.rows.forEach((r, i) => {
          if (!keep[i]) return void skipped++;
          flush();
          const l = h('div', { className: 'cmp-text cmp-l' + (r.left == null ? ' none' : '') });
          const rt = h('div', { className: 'cmp-text cmp-r' + (r.right == null ? ' none' : '') });
          fillText(l, r.left, r.marks?.a);
          fillText(rt, r.right, r.marks?.b);
          const row = h(
            'div',
            { className: `cmp-row ${r.type}` },
            h('div', { className: 'cmp-num' }, r.ln == null ? '' : String(r.ln)),
            l,
            h('div', { className: 'cmp-num' }, r.rn == null ? '' : String(r.rn)),
            rt,
          );
          if (r.type !== 'eq' && !inBlock) blocks.push(row);
          inBlock = r.type !== 'eq';
          frag.append(row);
        });
        flush();
        if (d.identical && onlyDiff) frag.append(h('div', { className: 'cmp-empty' }, L('Fark yok.')));
        body.replaceChildren(frag);
        body.scrollTop = 0;
      }

      const box = h(
        'div',
        { className: 'modal compare' },
        head,
        h('div', { className: 'cmp-tools' }, summary, h('span', { className: 'cmp-grow' }), h('label', { className: 'cmp-only' }, only, L('Yalnız farklar')), prev, next),
        body,
        h('div', { className: 'actions' }, h('button', { onclick: close }, L('Kapat'))),
      );
      box.addEventListener('keydown', (e) => {
        if (e.key !== 'F7') return;
        e.preventDefault();
        go(e.shiftKey ? -1 : 1);
      });
      void draw().then(() => body.focus());
      return box;
    },
    () => {},
  );
}
