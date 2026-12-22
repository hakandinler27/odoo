// Odak modu (imlecin olduğu paragraf dışında her şey soluk) ve daktilo kaydırması (imleç satırı ortada kalır).
import { EditorState, type Extension, Transaction } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { focusRange } from '../shared/blocks.js';
import { blocksOf, lineAt } from './blocks';

const bright = Decoration.line({ class: 'cm-focus-line' });

function focusLines(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = blocksOf(state);
  const { from, to } = state.selection.main;
  const a = focusRange(doc, lineAt(state, from)).from;
  const z = focusRange(doc, lineAt(state, to)).to;
  const out = [];
  for (const r of view.visibleRanges) {
    for (let pos = r.from; pos <= r.to; ) {
      const line = state.doc.lineAt(pos);
      if (line.number > a && line.number <= z + 1) out.push(bright.range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(out, true);
}

export const focusMode = (): Extension => [
  EditorView.editorAttributes.of({ class: 'cm-dim' }),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = focusLines(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = focusLines(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  ),
];

/** Klavyeyle yazma ve gezinmede imleci ortalar; fareyle tıklama sayfayı oynatmaz. */
export const typewriter = (): Extension => [
  EditorView.editorAttributes.of({ class: 'cm-typewriter' }),
  EditorState.transactionExtender.of((tr) => {
    const event = tr.annotation(Transaction.userEvent) ?? '';
    if (!event || (!tr.docChanged && !tr.selection) || /^select\.pointer|\.drop$/.test(event)) return null;
    return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) };
  }),
];
