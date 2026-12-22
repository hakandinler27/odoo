// Blok ve anahat (outliner) işlemlerinin editör tarafı: shared/blocks.js'in hesapladığı değişiklikleri tek bir
// geri alma adımı olarak uygular; listelerde Tab / Shift+Tab ve Alt+↑/↓ davranışını verir.
import { indentLess, indentMore, isolateHistory } from '@codemirror/commands';
import { foldedRanges, foldEffect } from '@codemirror/language';
import { type EditorState, type StateEffect, Text } from '@codemirror/state';
import type { EditorView, KeyBinding } from '@codemirror/view';
import {
  areSiblings,
  blockAt,
  deleteBlock,
  duplicateBlock,
  idPlace,
  indentItems,
  itemsIn,
  moveStep,
  moveTo,
  outdentItems,
  parseBlocks,
  turnInto,
} from '../shared/blocks.js';
import { zoomField } from './zoom-state';

export type Doc = ReturnType<typeof parseBlocks>;
export type Block = Doc['blocks'][number];
type Edit = NonNullable<ReturnType<typeof moveTo>>;
export type TurnKind = Parameters<typeof turnInto>[2];
export type Target = Parameters<typeof moveTo>[2];

const cache = new WeakMap<Text, Doc>();
/** Notun blokları (belge başına bir kez ayrıştırılır). Satırlar 0 tabanlıdır. */
export function blocksOf(state: EditorState): Doc {
  let doc = cache.get(state.doc);
  if (!doc) cache.set(state.doc, (doc = parseBlocks(state.doc.toString().split('\n'))));
  return doc;
}
export const lineAt = (state: EditorState, pos: number) => state.doc.lineAt(pos).number - 1;
/** Satırın (0 tabanlı) belgedeki başlangıcı. */
export const lineStart = (state: EditorState, line: number) => state.doc.line(Math.min(line + 1, state.doc.lines)).from;

/**
 * Hesaplanan düzenlemeyi uygular: imleç kendi satırıyla birlikte taşınır, taşınan katlanmış bölümler katlı kalır.
 * Yakınlaşılmış bölümün dışını değiştirecek işlem uygulanmaz (allowOutside: silme gibi, yakınlaşmadan çıkaranlar).
 */
function apply(view: EditorView, edit: Edit | null, userEvent: string, opts: { cursor?: boolean; allowOutside?: boolean } = {}): boolean {
  if (!edit || view.state.readOnly) return false;
  const { state } = view;
  const zoom = state.field(zoomField, false);
  if (zoom && !opts.allowOutside && edit.changes.some((c) => c.from < zoom.from || c.to > zoom.to)) return false;
  const changes = state.changes(edit.changes);
  const next = changes.apply(state.doc);
  const moved = (pos: number) => {
    const line = state.doc.lineAt(pos);
    const to = edit.map(line.number - 1, pos - line.from);
    if (!to) return null;
    const l = next.line(to.line + 1);
    return Math.min(l.from + to.ch, l.to);
  };
  const place = (pos: number) => moved(pos) ?? changes.mapPos(pos, 1);
  const sel = state.selection.main;
  const at = next.line(Math.min(edit.line + 1, next.lines));
  const effects: StateEffect<unknown>[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    if (!edit.changes.some((c) => c.from <= from && c.to >= from)) return;
    const a = moved(from);
    const b = moved(to);
    if (a != null && b != null && a < b) effects.push(foldEffect.of({ from: a, to: b }));
  });
  view.dispatch({
    changes,
    selection: opts.cursor ? { anchor: at.to } : { anchor: place(sel.anchor), head: place(sel.head) },
    effects,
    userEvent,
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
  });
  return true;
}

// ---------- Liste komutları ----------

/** Seçimin kapsadığı liste öğeleri; seçim bütünüyle listede değilse null. */
function selectedItems(state: EditorState) {
  if (state.selection.ranges.length > 1) return null;
  const { from, to, empty } = state.selection.main;
  const last = state.doc.lineAt(to);
  // Sonraki satırın başında biten seçim o satırı kapsamaz.
  const end = !empty && last.from === to && last.number > 1 ? last.number - 2 : last.number - 1;
  return itemsIn(blocksOf(state), lineAt(state, from), Math.max(end, lineAt(state, from)));
}

/** Listede öğeyi alt öğeleriyle içeri alır; liste dışında normal girinti. */
export function indent(view: EditorView): boolean {
  const items = selectedItems(view.state);
  if (!items) return indentMore(view);
  apply(view, indentItems(blocksOf(view.state), items), 'input.indent');
  return true;
}
export function outdent(view: EditorView): boolean {
  const items = selectedItems(view.state);
  if (!items) return indentLess(view);
  apply(view, outdentItems(blocksOf(view.state), items), 'delete.dedent');
  return true;
}
const moveItems = (dir: 1 | -1) => (view: EditorView) => {
  const doc = blocksOf(view.state);
  const items = selectedItems(view.state);
  if (!items || !areSiblings(doc, items)) return false; // Liste dışında CodeMirror'ın satır taşıması çalışır.
  apply(view, moveStep(doc, items, dir), 'move.line');
  return true;
};

/** defaultKeymap'ten önce gelmelidir. */
export const outlineKeymap: KeyBinding[] = [
  { key: 'Alt-ArrowUp', run: moveItems(-1) },
  { key: 'Alt-ArrowDown', run: moveItems(1) },
  { key: 'Tab', run: indent, shift: outdent },
  { key: 'Mod-]', run: indent },
  { key: 'Mod-[', run: outdent },
];

// ---------- Blok işlemleri (tutamaç menüsü ve sürükleme) ----------

const EVENT = 'input.block';
export const moveBlockTo = (view: EditorView, b: Block, target: Target) => apply(view, moveTo(blocksOf(view.state), b, target), EVENT);
export const moveBlock = (view: EditorView, b: Block, dir: 1 | -1) => apply(view, moveStep(blocksOf(view.state), [b], dir), EVENT);
export const duplicate = (view: EditorView, b: Block) => apply(view, duplicateBlock(blocksOf(view.state), b), EVENT, { cursor: true });
export const remove = (view: EditorView, b: Block) => apply(view, deleteBlock(blocksOf(view.state), b), EVENT, { allowOutside: true });
export const convert = (view: EditorView, b: Block, kind: TurnKind) => apply(view, turnInto(blocksOf(view.state), b, kind), EVENT);

/**
 * Bloğun kimliğini döndürür; yoksa yeni bir kimlik ekler. Boş satır, başlık ve çizgide null
 * (başlıklara `[[Not#Başlık]]` ile bağlanılır).
 */
export function blockId(view: EditorView, line = lineAt(view.state, view.state.selection.main.head)): string | null {
  const doc = blocksOf(view.state);
  const b = blockAt(doc, line);
  const place = b && idPlace(doc, b);
  if (!place) return null;
  if ('id' in place) return place.id;
  const id = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  const at = view.state.doc.line(place.line + 1).to;
  // Tablo, kod ve matematikte kimlik kendi satırındadır; altındaki metne yapışmasın.
  const insert = place.own ? `\n\n^${id}${doc.lines[place.line + 1]?.trim() ? '\n' : ''}` : ' ^' + id;
  view.dispatch({ changes: { from: at, insert }, userEvent: 'input' });
  return id;
}
