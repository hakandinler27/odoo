// Kasa genelinde bul ve değiştir: Ara sekmesindeki "Değiştir" satırı ve onay penceresi.
// Eşleştirme kuralları shared/replace.js içindedir; dosyalara yalnız ana süreç yazar.
import { L } from './i18n';
import { dirname, noteName } from '../shared/links.js';
import { replaceTarget } from '../shared/replace.js';
import './styles/export-replace.css';
import type { ReplaceNote } from './types';
import { debounce, h, openModal, toast } from './ui';

interface Deps {
  /** Açık notlardaki kaydedilmemiş değişiklikleri diske yazar. */
  save(): Promise<void>;
  /** Değiştirme bitince: kasa görünümünü, değişen açık notları ve arama sonuçlarını yeniler. */
  done(changed: string[]): unknown;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Metni, verilen aralıkları `tag` ile sararak düğümlere böler. */
function marked(text: string, marks: [number, number][], tag: 'del' | 'ins'): Node[] {
  const out: Node[] = [];
  let pos = 0;
  for (const [a, b] of marks) {
    if (a > pos) out.push(document.createTextNode(text.slice(pos, a)));
    out.push(h(tag, {}, text.slice(a, b)));
    pos = b;
  }
  if (pos < text.length) out.push(document.createTextNode(text.slice(pos)));
  return out;
}

const counts = (matches: number, notes: number) => L`${matches} eşleşme · ${notes} not`;

/** Önizlemeyi gösterir; onaylanırsa seçili not yollarını döndürür. */
function confirmReplace(notes: ReplaceNote[], shown: string, replacement: string, flags: string[]): Promise<string[] | null> {
  return new Promise((resolve) => {
    openModal(
      (close) => {
        const picked = new Set(notes.map((n) => n.path));
        const total = h('span', { className: 'total' });
        const ok = h('button', { className: 'danger' });
        const toggleAll = h('button', {});
        const rows = new Map<string, { row: HTMLElement; box: HTMLInputElement }>();
        const update = () => {
          const chosen = notes.filter((n) => picked.has(n.path));
          const matches = chosen.reduce((sum, n) => sum + n.count, 0);
          total.textContent =
            chosen.length === notes.length
              ? counts(matches, chosen.length)
              : L`${counts(matches, chosen.length)} seçili (toplam ${notes.length} not)`;
          ok.textContent = matches ? L`${matches} eşleşmeyi değiştir` : L('Değiştir');
          ok.disabled = !matches;
          toggleAll.textContent = chosen.length === notes.length ? L('Hiçbirini seçme') : L('Tümünü seç');
          for (const [path, { row, box }] of rows) {
            box.checked = picked.has(path);
            row.classList.toggle('off', !box.checked);
          }
        };
        toggleAll.onclick = () => {
          const all = picked.size === notes.length;
          picked.clear();
          if (!all) for (const n of notes) picked.add(n.path);
          update();
        };
        const done = (value: string[] | null) => {
          close();
          resolve(value);
        };
        ok.onclick = () => done(notes.filter((n) => picked.has(n.path)).map((n) => n.path));

        const list = h(
          'div',
          { className: 'replace-list' },
          ...notes.map((n) => {
            const box = h('input', { type: 'checkbox', checked: true });
            box.onchange = () => {
              if (box.checked) picked.add(n.path);
              else picked.delete(n.path);
              update();
            };
            const row = h(
              'div',
              { className: 'replace-note', dataset: { path: n.path } },
              h(
                'label',
                {},
                box,
                h('span', { className: 'name' }, noteName(n.path)),
                h('span', { className: 'path' }, dirname(n.path)),
                h('span', { className: 'count' }, String(n.count)),
              ),
              h(
                'div',
                { className: 'replace-lines' },
                ...n.lines.map((l) =>
                  h(
                    'div',
                    { className: 'replace-line' },
                    h('span', { className: 'ln' }, String(l.line + 1)),
                    h(
                      'div',
                      { className: 'text' },
                      h('div', { className: 'before' }, ...marked(l.before, l.beforeMarks, 'del')),
                      h('div', { className: 'after' }, ...marked(l.after, l.afterMarks, 'ins')),
                    ),
                  ),
                ),
              ),
              n.lineCount > n.lines.length && h('div', { className: 'replace-more' }, L`+${n.lineCount - n.lines.length} satır daha`),
            );
            rows.set(n.path, { row, box });
            return row;
          }),
        );
        update();
        queueMicrotask(() => ok.focus());
        return h(
          'div',
          { className: 'modal replace-dialog' },
          h('h4', {}, L('Tümünü değiştir')),
          h(
            'div',
            { className: 'replace-summary' },
            h('del', {}, shown),
            h('span', { className: 'arrow' }, '→'),
            replacement ? h('ins', {}, replacement) : h('span', { className: 'empty' }, L('silinecek')),
            ...flags.map((f) => h('span', { className: 'chip' }, f)),
          ),
          h('div', { className: 'replace-bar' }, total, notes.length > 1 && toggleAll),
          list,
          h('div', { className: 'replace-warn' }, L('Değişiklikler doğrudan dosyalara yazılır ve buradan geri alınamaz.')),
          h('div', { className: 'actions' }, h('button', { onclick: () => done(null) }, L('Vazgeç')), ok),
        );
      },
      () => resolve(null),
    );
  });
}

export function initReplace(deps: Deps) {
  const api = window.api;
  const search = $<HTMLInputElement>('search-input');
  const input = $<HTMLInputElement>('replace-input');
  const toggle = $('replace-toggle');
  const panel = $('replace-panel');
  const caseBtn = $('replace-case');
  const hint = $('replace-hint');
  const button = $<HTMLButtonElement>('replace-all');
  let caseSensitive = false;
  let busy = false;
  let seq = 0;

  const setHint = (text: string, warn = false) => {
    hint.textContent = text;
    hint.classList.toggle('warn', warn);
  };

  /** Eşleşme sayısını (yazmayı beklemeden) gösterir. */
  const count = debounce(async (id: number, query: string) => {
    const plan = await api.replacePreview(query, input.value, caseSensitive).catch(() => null);
    if (id !== seq || !plan) return;
    if (plan.reason) return setHint(plan.reason, true);
    const matches = plan.notes.reduce((sum, n) => sum + n.count, 0);
    button.disabled = busy || !matches;
    setHint(matches ? counts(matches, plan.notes.length) : L('Eşleşme yok.'), !matches);
  }, 180);

  /** Sorgu, seçenekler ya da kasa değişince düğmeyi ve açıklamayı günceller. */
  function sync() {
    if (panel.hidden) return;
    const id = ++seq;
    const query = search.value.trim();
    const target = replaceTarget(query);
    input.placeholder = target.clause?.kind === 'regex' ? L('Yerine… ($1, $2 ile gruplar)') : L('Yerine yazılacak metin…');
    if (!target.clause) {
      button.disabled = true;
      return setHint(target.reason, true);
    }
    button.disabled = busy;
    count(id, query);
  }

  async function run() {
    if (busy || panel.hidden) return;
    const query = search.value.trim();
    const replacement = input.value;
    const sensitive = caseSensitive;
    const target = replaceTarget(query);
    if (!target.clause) return void sync();
    busy = true;
    button.disabled = true;
    try {
      await deps.save(); // Önizleme, açık notların son hâlini görsün.
      const plan = await api.replacePreview(query, replacement, sensitive);
      if (plan.reason) return toast(plan.reason, 'error');
      if (!plan.notes.length) return toast(L('Değiştirilecek eşleşme yok.'));
      const isRegex = target.clause.kind === 'regex';
      const shown = isRegex ? `/${target.clause.value}/` : (target.clause.raw ?? target.clause.value);
      const flags = [isRegex ? L('düzenli ifade') : '', sensitive ? L('büyük/küçük harfe duyarlı') : ''].filter(Boolean);
      const paths = await confirmReplace(plan.notes, shown, replacement, flags);
      if (!paths?.length) return;
      await deps.save();
      const res = await api.replaceApply(query, replacement, sensitive, paths);
      if (res.reason) toast(res.reason, 'error');
      else if (res.matches) toast(L`${res.matches} eşleşme ${res.notes} notta değiştirildi.`);
      else toast(L('Hiçbir şey değişmedi; notlar bu arada değişmiş olabilir.'));
      if (res.failed.length) {
        toast(L`${res.failed.length} not yazılamadı: ${res.failed.map((f) => noteName(f.path)).slice(0, 3).join(', ')}`, 'error');
      }
      await deps.done(res.changed);
    } catch (err) {
      toast(L`Değiştirilemedi: ${message(err)}`, 'error');
    } finally {
      busy = false;
      sync();
    }
  }

  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      sync();
      input.focus();
    }
  };
  caseBtn.onclick = () => {
    caseSensitive = !caseSensitive;
    caseBtn.setAttribute('aria-pressed', String(caseSensitive));
    sync();
  };
  search.addEventListener('input', sync);
  input.addEventListener('input', sync);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !button.disabled) void run();
  });
  button.onclick = () => void run();
  return { sync };
}
