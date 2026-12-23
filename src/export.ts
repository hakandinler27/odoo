// Notu PDF olarak dışa aktarma ve yazdırma. İşlenmiş not, ekranda görünmeyen #print-root içine
// çizilir; yazdırma stilleri (styles/export-replace.css) kâğıda yalnız onu çıkarır.
import { L } from './i18n';
import { noteName } from '../shared/links.js';
import './styles/export-replace.css';
import { h, openModal, toast } from './ui';

export type ExportKind = 'pdf' | 'print';
interface Deps {
  /** Markdown -> HTML (uygulamanın kendi işleyicisi). */
  render(text: string, path: string): string;
  /** Gömülü notları, diyagramları ve eklenti bloklarını doldurur; bitince çözülür. */
  fill(root: HTMLElement, path: string): Promise<unknown>;
}
interface Options {
  title: boolean;
  props: boolean;
}

const KEY = 'export';
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const within = (work: Promise<unknown>, ms: number) => Promise.race([work.catch(() => {}), wait(ms)]);

function loadOptions(): Options {
  try {
    return { title: true, props: false, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { title: true, props: false };
  }
}

export function printRoot(): HTMLElement {
  let root = document.getElementById('print-root');
  if (!root) {
    root = h('div', { id: 'print-root', className: 'markdown' });
    root.setAttribute('aria-hidden', 'true');
    document.body.append(root);
  }
  return root;
}

/** Uygulanabilir seçenek varsa sorar; vazgeçilirse null. */
function askOptions(kind: ExportKind, name: string, can: Options): Promise<Options | null> {
  const saved = loadOptions();
  if (!can.title && !can.props) return Promise.resolve(saved);
  return new Promise((resolve) => {
    openModal(
      (close) => {
        const check = (key: keyof Options, label: string) => {
          const box = h('input', { type: 'checkbox', checked: saved[key] });
          box.onchange = () => (saved[key] = box.checked);
          return h('label', { dataset: { option: key } }, box, label);
        };
        const go = h(
          'button',
          {
            className: 'go',
            onclick: () => {
              localStorage.setItem(KEY, JSON.stringify(saved));
              close();
              resolve(saved);
            },
          },
          kind === 'pdf' ? L('PDF oluştur') : L('Yazdır'),
        );
        queueMicrotask(() => go.focus());
        const cancel = h('button', {}, L('Vazgeç'));
        cancel.onclick = () => {
          close();
          resolve(null);
        };
        return h(
          'div',
          { className: 'modal export-dialog' },
          h('h4', {}, kind === 'pdf' ? L('PDF olarak dışa aktar') : L('Yazdır')),
          h('div', { className: 'note' }, name),
          can.title && check('title', L('Not adını başlık olarak ekle')),
          can.props && check('props', L('Özellikleri (frontmatter) göster')),
          h('div', { className: 'actions' }, cancel, go),
        );
      },
      () => resolve(null),
    );
  });
}

/** Eşzamansız içerik (gömmeler, diyagramlar, eklenti blokları, görseller, yazı tipleri) yerleşene kadar bekler. */
export async function settle(root: HTMLElement, filling: Promise<unknown>) {
  await within(filling, 15000);
  // Eklenti blokları kendi hızında çizilir; boş kalanlara kısa bir süre tanı.
  const pending = '.plugin-block:empty, .diagram[data-diagram]:empty, .embed[data-embed]:not(.embed-error):empty';
  for (const until = performance.now() + 1500; root.querySelector(pending) && performance.now() < until; ) await wait(50);
  // Katlanmış bilgi kutuları kâğıtta açık olsun.
  for (const el of root.querySelectorAll('details')) el.open = true;
  const images = [...root.querySelectorAll('img')].map((img) =>
    img.complete
      ? null
      : new Promise<void>((done) => {
          img.addEventListener('load', () => done(), { once: true });
          img.addEventListener('error', () => done(), { once: true });
        }),
  );
  await within(Promise.all(images), 10000);
  await within(document.fonts.ready, 3000);
  // Yerleşimin tamamlanması için iki kare (pencere gizliyse kare gelmez; süre sınırı var).
  await within(new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), 300);
}

export function actionToast(text: string, label: string, run: () => unknown) {
  const el = h('div', { className: 'toast toast-action' }, h('span', {}, text));
  el.append(
    h(
      'button',
      {
        onclick: () => {
          el.remove();
          void run();
        },
      },
      label,
    ),
  );
  document.getElementById('toasts')!.append(el);
  setTimeout(() => el.remove(), 9000);
}

let busy = false;

/** Notu işleyip PDF'e yazar ya da yazıcıya gönderir. */
export async function exportNote(kind: ExportKind, path: string, text: string, deps: Deps) {
  if (busy) return;
  busy = true;
  const api = window.api;
  const root = printRoot();
  try {
    const name = noteName(path);
    const draft = h('div', {});
    draft.innerHTML = deps.render(text, path);
    const props = draft.querySelector(':scope > .props');
    const first = [...draft.children].find((el) => el !== props);
    // Not zaten bir H1 ile başlıyorsa başlık seçeneği sunulmaz.
    const can = { title: first?.tagName !== 'H1', props: !!props };
    const opts = await askOptions(kind, name, can);
    if (!opts) return;

    if (props && !opts.props) props.remove();
    if (can.title && opts.title) draft.prepend(h('h1', { className: 'print-title' }, name));
    root.replaceChildren(...draft.childNodes);
    await settle(root, deps.fill(root, path));

    if (kind === 'pdf') {
      const file = await api.exportPdf(name);
      if (!file) return;
      actionToast(L`PDF kaydedildi: ${file.split(/[\\/]/).pop()}`, L('Aç'), async () => {
        const problem = await api.openExport();
        if (problem) toast(L`Açılamadı: ${problem}`, 'error');
      });
    } else {
      const res = await api.print();
      if (!res.ok && res.reason && !/cancel/i.test(res.reason)) toast(L`Yazdırılamadı: ${res.reason}`, 'error');
    }
  } catch (err) {
    toast(kind === 'pdf' ? L`PDF oluşturulamadı: ${message(err)}` : L`Yazdırılamadı: ${message(err)}`, 'error');
  } finally {
    root.replaceChildren();
    busy = false;
  }
}
