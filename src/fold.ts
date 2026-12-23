// Katlama: başlıkların ve alt öğesi olan liste öğelerinin yanında (satırın üstüne gelince) beliren
// ok ile bölüm kapatılıp açılır. Editör ortalandığı için kenar sütunu (foldGutter) yerine satır içi ok kullanılır.
import {
  codeFolding,
  foldable,
  foldCode,
  foldedRanges,
  foldEffect,
  foldNodeProp,
  foldService,
  forceParsing,
  syntaxTree,
  unfoldCode,
  unfoldEffect,
} from '@codemirror/language';
import { type EditorState, type Extension, type Range, type StateEffect } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { L } from './i18n';
import './styles/table-fold.css';

type DocRange = { from: number; to: number };

/**
 * Markdown ayrıştırıcısı için ek: paragraf, alıntı, kod bloğu gibi blokların sözdizimi ağacından gelen
 * katlanabilirliğini kapatır; yalnız başlıklar (lang-markdown) ve liste öğeleri (aşağıdaki servis) katlanır.
 */
export const noBlockFolding = { props: [foldNodeProp.add((type) => (type.is('Block') ? () => null : undefined))] };

/** Birden çok satıra yayılan liste öğesi: ilk satırın sonundan öğenin sonuna kadar katlanır. */
const listFold = foldService.of((state, start, end) => {
  for (let node: { name: string; from: number; to: number; parent: any } | null = syntaxTree(state).resolveInner(end, -1); node; node = node.parent) {
    if (node.from < start) break;
    if (node.name !== 'ListItem') continue;
    const to = node.from + state.sliceDoc(node.from, node.to).trimEnd().length;
    if (to > end && state.doc.lineAt(to).number > state.doc.lineAt(end).number) return { from: end, to };
  }
  return null;
});

/** Satır katlanabiliyorsa aralığı; frontmatter (YAML) satırları katlanmaz. */
function rangeAt(state: EditorState, from: number, to: number): DocRange | null {
  if (from === to) return null;
  for (let n: { name: string; parent: any } | null = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.name === 'Frontmatter') return null;
  }
  return foldable(state, from, to);
}

/** `pos` satırının sonunda başlayan katlanmış aralık. */
function foldedAt(state: EditorState, lineEnd: number): DocRange | null {
  let found: DocRange | null = null;
  foldedRanges(state).between(lineEnd, lineEnd, (from, to) => {
    if (from === lineEnd) found = { from, to };
  });
  return found;
}

/** İmleç katlanan aralığın içindeyse başına alınır (yoksa CodeMirror katlamayı hemen geri açar). */
function foldRanges(view: EditorView, ranges: DocRange[]) {
  if (!ranges.length) return;
  const head = view.state.selection.main.head;
  const inside = ranges.find((r) => head > r.from && head <= r.to);
  view.dispatch({
    effects: ranges.map((r) => foldEffect.of(r)),
    selection: inside ? { anchor: inside.from } : undefined,
  });
}

function toggleLine(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos);
  const folded = foldedAt(view.state, line.to);
  if (folded) return view.dispatch({ effects: unfoldEffect.of(folded) });
  const range = rangeAt(view.state, line.from, line.to);
  if (range) foldRanges(view, [range]);
}

/** En dıştaki bütün başlık bölümlerini ve listeleri katlar. */
export function foldAll(view: EditorView) {
  const { state } = view;
  forceParsing(view, state.doc.length, 500);
  const ranges: DocRange[] = [];
  for (let pos = 0; pos <= state.doc.length; ) {
    const line = state.doc.lineAt(pos);
    const range = foldedAt(state, line.to) ? null : rangeAt(view.state, line.from, line.to);
    if (range) ranges.push(range);
    pos = (range ? state.doc.lineAt(range.to) : line).to + 1;
  }
  foldRanges(view, ranges);
  return true;
}

export function unfoldAll(view: EditorView) {
  const effects: StateEffect<unknown>[] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => void effects.push(unfoldEffect.of({ from, to })));
  if (effects.length) view.dispatch({ effects });
  return true;
}

class Chevron extends WidgetType {
  /** level: başlık düzeyi (ok, büyük yazılı satırda dikeyde ortalansın diye); liste öğesinde 0. */
  constructor(
    readonly open: boolean,
    readonly level: number,
  ) {
    super();
  }
  eq(other: Chevron) {
    return other.open === this.open && other.level === this.level;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = `cm-fold-chevron cm-fold-h${this.level}` + (this.open ? '' : ' cm-fold-closed');
    el.dataset.fold = this.open ? 'open' : 'closed';
    el.title = this.open ? L('Katla') : L('Aç@@katlama');
    el.setAttribute('aria-hidden', 'true');
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      toggleLine(view, view.posAtDOM(el));
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function chevrons(view: EditorView): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      const closed = !!foldedAt(state, line.to);
      if (!closed && !rangeAt(state, line.from, line.to)) continue;
      // Girintili liste öğesinde ok, madde işaretinin hemen soluna gelir.
      const at = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
      const level = /^#{1,6}(?=\s)/.exec(line.text)?.[0].length ?? 0;
      out.push(Decoration.widget({ widget: new Chevron(!closed, level), side: -1 }).range(at));
    }
  }
  return Decoration.set(out, true);
}

const chevronPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = chevrons(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        foldedRanges(u.startState) !== foldedRanges(u.state)
      ) {
        this.decorations = chevrons(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** Başlık ve liste katlama (bütün görünümlerde). */
export function folding(): Extension {
  return [
    codeFolding({ placeholderText: '…' }),
    listFold,
    chevronPlugin,
    keymap.of([
      { key: 'Ctrl-Shift-[', mac: 'Cmd-Alt-[', run: foldCode },
      { key: 'Ctrl-Shift-]', mac: 'Cmd-Alt-]', run: unfoldCode },
      { key: 'Ctrl-Alt-[', run: foldAll },
      { key: 'Ctrl-Alt-]', run: unfoldAll },
    ]),
  ];
}
