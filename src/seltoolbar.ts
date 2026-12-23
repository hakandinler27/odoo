// Seçim çubuğu: canlı önizlemede metin seçilince üstünde beliren biçim düğmeleri. Aynı biçimler komut
// paletinden de (seçim yoksa imlecin olduğu kelimeye) uygulanır.
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, StateField } from '@codemirror/state';
import { EditorView, showTooltip, type Tooltip, type TooltipView } from '@codemirror/view';
import { isMarked, toggleMark } from '../shared/format.js';
import { L } from './i18n';
import { h } from './ui';
import './styles/blocks.css';

export type FormatKind = 'bold' | 'italic' | 'strike' | 'highlight' | 'code' | 'link' | 'wikilink';
const MARKS: Partial<Record<FormatKind, string>> = { bold: '**', italic: '*', strike: '~~', highlight: '==', code: '`' };
const BUTTONS: [FormatKind, string, string][] = [
  ['bold', 'B', L('Kalın')],
  ['italic', 'I', L('İtalik')],
  ['strike', 'S', L('Üstü çizili')],
  ['highlight', 'A', L('Vurgu')],
  ['code', '</>', L('Kod')],
  ['link', '↗', L('Bağlantı (adres)')],
  ['wikilink', '[[ ]]', L('Not bağlantısı')],
];

export function formatSelection(view: EditorView, kind: FormatKind) {
  const { state } = view;
  let { from, to } = state.selection.main;
  if (from === to) {
    const word = state.wordAt(from);
    if (word) ({ from, to } = word);
  }
  const done = { userEvent: 'input.format', annotations: isolateHistory.of('full'), scrollIntoView: true } as const;
  const mark = MARKS[kind];
  if (mark && from < to) {
    const r = toggleMark(state.doc.toString(), from, to, mark);
    if (r.changes.length) view.dispatch({ changes: r.changes, selection: { anchor: r.from, head: r.to }, ...done });
  } else {
    const text = state.sliceDoc(from, to);
    const isUrl = /^(?:https?:\/\/|mailto:)\S+$/i.test(text);
    const [open, close] = mark ? [mark, mark] : kind === 'wikilink' ? ['[[', ']]'] : isUrl ? ['[](', ')'] : ['[', ']()'];
    // Bağlantıda imleç doldurulacak yere gelir: adres ya da (seçim zaten adresse) görünen ad.
    const at = kind === 'link' ? (isUrl ? from + 1 : from + open.length + text.length + (text ? 2 : 0)) : from + open.length + text.length;
    view.dispatch({ changes: [{ from, insert: open }, { from: to, insert: close }], selection: { anchor: at }, ...done });
  }
  view.focus();
}

function create(view: EditorView): TooltipView {
  const buttons = BUTTONS.map(([kind, label, title]) => {
    const b = h('button', { type: 'button', title, ariaLabel: title, tabIndex: -1, className: 'f-' + kind, dataset: { format: kind } }, label);
    b.onclick = () => formatSelection(view, kind);
    return b;
  });
  const dom = h('div', { className: 'cm-seltoolbar' }, ...buttons);
  dom.setAttribute('role', 'toolbar');
  dom.setAttribute('aria-label', L('Seçimi biçimlendir'));
  dom.addEventListener('mousedown', (e) => e.preventDefault()); // Seçim ve odak editörde kalsın.
  const mark = () => {
    const { from, to } = view.state.selection.main;
    if (to - from > 20000) return;
    const text = view.state.doc.toString();
    for (const b of buttons) {
      const m = MARKS[b.dataset.format as FormatKind];
      if (m) b.classList.toggle('on', isMarked(text, from, to, m));
    }
  };
  mark();
  return { dom, update: (u) => void ((u.docChanged || u.selectionSet) && mark()) };
}

function tooltip(state: EditorState): Tooltip | null {
  const { main, ranges } = state.selection;
  if (main.empty || ranges.length > 1 || !state.sliceDoc(main.from, main.to).trim()) return null;
  for (let n: { name: string; parent: any } | null = syntaxTree(state).resolveInner(main.from, 1); n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'Frontmatter') return null;
  }
  return { pos: main.from, above: true, create };
}
const field = StateField.define<Tooltip | null>({
  create: tooltip,
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value;
    const next = tooltip(tr.state);
    return next && value && next.pos === value.pos ? value : next;
  },
  provide: (f) => showTooltip.from(f),
});

/** Fareyle seçim sürerken çubuk gizlidir (styles/blocks.css: data-selecting). */
export const selectionToolbar = (): Extension => [
  field,
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.cm-tooltip')) return false;
      view.dom.dataset.selecting = '';
      window.addEventListener('mouseup', () => delete view.dom.dataset.selecting, { once: true, capture: true });
      return false;
    },
  }),
];
