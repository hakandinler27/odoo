import { fold } from '../shared/links.js';
import { L } from './i18n';
type Child = Node | string | null | undefined | false;

/** Küçük DOM yardımcı işlevi. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { dataset, ...rest } = props as any;
  Object.assign(el, rest);
  if (dataset) Object.assign(el.dataset, dataset);
  for (const c of children) if (c) el.append(c);
  return el;
}

const root = () => document.getElementById('modal-root')!;

export function openModal(build: (close: () => void) => HTMLElement, onDismiss: () => void) {
  const prevFocus = document.activeElement as HTMLElement | null;
  const close = () => {
    overlay.remove();
    prevFocus?.focus?.();
  };
  const overlay = h('div', { className: 'overlay' });
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) {
      close();
      onDismiss();
    }
  });
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      close();
      onDismiss();
    }
  });
  overlay.append(build(close));
  root().append(overlay);
  return close;
}

export const isModalOpen = () => root().childElementCount > 0;

/** Metin sorar. validate bir hata iletisi döndürürse pencere kapanmaz. */
export function promptText(
  title: string,
  initial = '',
  validate?: (value: string) => string | null,
): Promise<string | null> {
  return new Promise((resolve) => {
    openModal(
      (close) => {
        const input = h('input', { value: initial, spellcheck: false });
        const error = h('div', { className: 'error' });
        input.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault(); // Pencere kapanınca Enter editöre düşüp satır eklemesin.
          const value = input.value.trim();
          const problem = !value ? L('Boş olamaz') : (validate?.(value) ?? null);
          if (problem) return void (error.textContent = problem);
          close();
          resolve(value);
        });
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
        return h('div', { className: 'modal' }, h('h4', {}, title), input, error);
      },
      () => resolve(null),
    );
  });
}

export function confirmDialog(message: string, okLabel = L('Tamam')): Promise<boolean> {
  return new Promise((resolve) => {
    openModal(
      (close) => {
        const done = (value: boolean) => {
          close();
          resolve(value);
        };
        const ok = h('button', { className: 'danger', onclick: () => done(true) }, okLabel);
        queueMicrotask(() => ok.focus());
        return h(
          'div',
          { className: 'modal' },
          h('div', { className: 'message' }, message),
          h('div', { className: 'actions' }, h('button', { onclick: () => done(false) }, L('Vazgeç')), ok),
        );
      },
      () => resolve(false),
    );
  });
}

export interface PickItem {
  label: string;
  detail: string;
  value: string;
  /** Listede görünmeyen ikinci ad: komutlar İngilizce arayüzde Türkçe adlarıyla da bulunur. */
  alt?: string;
}

function fuzzyScore(query: string, text: string): number {
  const s = text.toLowerCase();
  const idx = s.indexOf(query);
  if (idx >= 0) return 1000 - idx * 2 - s.length * 0.1;
  let pos = 0;
  let score = 500;
  for (const ch of query) {
    const found = s.indexOf(ch, pos);
    if (found < 0) return -1;
    score -= found - pos;
    pos = found + 1;
  }
  return score - s.length * 0.1;
}

/** Hızlı geçiş penceresi. Eşleşme yoksa (ya da Shift+Enter ile) yazılan metni `create` olarak döndürür. */
export function quickPick(
  placeholder: string,
  items: PickItem[],
  opts: { create?: boolean } = {},
): Promise<{ value: string } | { create: string } | null> {
  const canCreate = opts.create !== false;
  return new Promise((resolve) => {
    openModal(
      (close) => {
        let shown: PickItem[] = [];
        let sel = 0;
        const input = h('input', { placeholder, spellcheck: false });
        const list = h('div', { className: 'list' });
        const finish = (result: { value: string } | { create: string }) => {
          close();
          resolve(result);
        };
        const render = () => {
          const q = input.value.trim().toLowerCase();
          shown = (
            q
              ? items
                  .map((it) => ({ it, score: Math.max(fuzzyScore(q, it.label), fuzzyScore(q, it.detail) - 200, it.alt && fold(it.alt).includes(fold(q)) ? 400 : -1) }))
                  .filter((x) => x.score >= 0)
                  .sort((a, b) => b.score - a.score)
                  .map((x) => x.it)
              : items
          ).slice(0, 50);
          sel = Math.min(sel, Math.max(shown.length - 1, 0));
          list.replaceChildren(
            ...shown.map((it, i) =>
              h(
                'div',
                { className: 'row' + (i === sel ? ' sel' : ''), onclick: () => finish({ value: it.value }) },
                h('span', {}, it.label),
                h('span', { className: 'dir' }, it.detail),
              ),
            ),
          );
          if (!shown.length && q) {
            list.append(
              canCreate
                ? h('div', { className: 'row sel' }, L`“${input.value.trim()}” notunu oluştur (Enter)`)
                : h('div', { className: 'row' }, L('Eşleşme yok')),
            );
          }
          list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
        };
        input.addEventListener('input', () => {
          sel = 0;
          render();
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (shown.length) sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
            render();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const typed = input.value.trim();
            if (shown[sel] && !e.shiftKey) finish({ value: shown[sel].value });
            else if (typed && canCreate) finish({ create: typed });
          }
        });
        render();
        queueMicrotask(() => input.focus());
        const hint = (keys: string, text: string) => h('span', {}, h('kbd', {}, keys), ' ' + text);
        const hints = h('div', { className: 'hints' }, hint('↑↓', L('gezin')), hint('Enter', canCreate ? L('aç') : L('seç')), canCreate && hint('Shift+Enter', L('oluştur')), hint('Esc', L('kapat')));
        return h('div', { className: 'modal' }, input, list, hints);
      },
      () => resolve(null),
    );
  });
}

export function contextMenu(e: MouseEvent, items: ({ label: string; danger?: boolean; run: () => void } | null)[]) {
  e.preventDefault();
  document.querySelector('.ctx-menu')?.remove();
  const menu = h(
    'div',
    { className: 'ctx-menu' },
    ...items.map((it) =>
      !it ? h('hr') :
      h(
        'div',
        {
          className: it.danger ? 'danger' : '',
          onclick: () => {
            menu.remove();
            it.run();
          },
        },
        it.label,
      ),
    ),
  );
  document.body.append(menu);
  const { innerWidth: w, innerHeight: ht } = window;
  menu.style.left = Math.min(e.clientX, w - menu.offsetWidth - 4) + 'px';
  menu.style.top = Math.min(e.clientY, ht - menu.offsetHeight - 4) + 'px';
  const dismiss = (ev: Event) => {
    if (ev.type === 'mousedown' && menu.contains(ev.target as Node)) return;
    menu.remove();
    window.removeEventListener('mousedown', dismiss, true);
    window.removeEventListener('keydown', dismiss, true);
  };
  window.addEventListener('mousedown', dismiss, true);
  window.addEventListener('keydown', dismiss, true);
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function toast(text: string, kind: 'info' | 'error' = 'info') {
  const el = h('div', { className: 'toast ' + kind }, text);
  document.getElementById('toasts')!.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000);
}
