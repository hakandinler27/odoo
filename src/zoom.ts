// Yakınlaşma: bir başlık bölümünü ya da liste öğesini tek başına gösterir; üstteki yol çubuğu üst düzeylere
// ve notun tamamına döndürür. Durum ve koruma kuralları src/zoom-state.ts içindedir.
import { foldedRanges, unfoldEffect } from '@codemirror/language';
import type { Extension, StateEffect } from '@codemirror/state';
import { EditorView, type Panel, showPanel } from '@codemirror/view';
import { blockLabel, trailOf, zoomBlock } from '../shared/blocks.js';
import { type Block, blocksOf, lineAt, lineStart } from './blocks';
import { icon } from './icons';
import { L } from './i18n';
import { h } from './ui';
import { setZoom, zoomField, zoomGuard } from './zoom-state';

/** Yakınlaşılan aralığın bloğu (satırı hâlâ bir başlık ya da öğeyse). */
function currentBlock(view: EditorView): Block | null {
  const z = view.state.field(zoomField, false);
  return z ? zoomBlock(blocksOf(view.state), lineAt(view.state, z.from)) : null;
}

export function zoomTo(view: EditorView, block: Block) {
  const { state } = view;
  const from = lineStart(state, block.from);
  const to = state.doc.line(block.end + 1).to;
  const effects: StateEffect<unknown>[] = [setZoom.of({ from, to })];
  // Katlanmış bir bloğa yakınlaşınca içeriği açılır.
  const head = state.doc.lineAt(from).to;
  foldedRanges(state).between(head, head, (a, b) => {
    if (a === head) effects.push(unfoldEffect.of({ from: a, to: b }));
  });
  const { from: a, to: b } = state.selection.main;
  view.dispatch({ effects, selection: a >= from && b <= to ? undefined : { anchor: head } });
  view.scrollDOM.scrollTop = 0;
  view.focus();
}

export function zoomOut(view: EditorView): boolean {
  if (!view.state.field(zoomField, false)) return false;
  view.dispatch({ effects: [setZoom.of(null), EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' })] });
  view.focus();
  return true;
}

/** İmlecin olduğu başlık bölümüne / öğeye yakınlaşır; zaten oradaysa notun tamamına döner. Yakınlaşacak blok yoksa false. */
export function toggleZoom(view: EditorView): boolean {
  const block = zoomBlock(blocksOf(view.state), lineAt(view.state, view.state.selection.main.head));
  const z = view.state.field(zoomField, false);
  if (z && (!block || lineStart(view.state, block.from) <= z.from)) return zoomOut(view);
  if (!block) return false;
  zoomTo(view, block);
  return true;
}

const crumbs = (view: EditorView): Panel => {
  const dom = h('nav', { className: 'cm-zoom', ariaLabel: L('Yakınlaşılan bölüm') });
  const draw = () => {
    const doc = blocksOf(view.state);
    const block = currentBlock(view);
    const button = (label: string, run: () => void, className = '') => h('button', { type: 'button', className, title: label, onclick: run }, label);
    const parts: Node[] = [button(L('Notun tamamı'), () => zoomOut(view))];
    const trail = block ? trailOf(doc, block) : [];
    trail.forEach((b, i) => {
      parts.push(h('span', { className: 'sep' }, '›'));
      const label = blockLabel(doc, b) || L('Boş');
      parts.push(i === trail.length - 1 ? h('span', { className: 'here', title: label }, label) : button(label, () => zoomTo(view, b)));
    });
    const close = h('button', { type: 'button', className: 'icon-btn close', title: L('Yakınlaşmadan çık'), ariaLabel: L('Yakınlaşmadan çık'), onclick: () => void zoomOut(view) });
    close.append(icon('x', 13));
    dom.replaceChildren(...parts, close);
  };
  draw();
  return {
    dom,
    top: true,
    update(u) {
      if (u.docChanged || u.startState.field(zoomField) !== u.state.field(zoomField)) draw();
    },
  };
};

export const zoom = (): Extension => [zoomField, zoomGuard, showPanel.from(zoomField, (z) => (z ? crumbs : null))];
