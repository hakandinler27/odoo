// Obsidian'ın Editor soyutlaması: CodeMirror 6 görünümünün üstünde { line, ch } konumlarıyla çalışan ince bir sarmalayıcı.
import * as cmd from '@codemirror/commands';
import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { clampPos, offsetToPos, posToOffset, rangeToOffsets, wordAt, type EditorPosition } from '../../shared/obsidian/editor-pos.js';

export type { EditorPosition };
export interface EditorRange {
  from: EditorPosition;
  to: EditorPosition;
}
export interface EditorSelectionLike {
  anchor: EditorPosition;
  head: EditorPosition;
}
interface EditorChange {
  text: string;
  from: EditorPosition;
  to?: EditorPosition;
}
export interface EditorTransaction {
  replaceSelection?: string;
  changes?: EditorChange[];
  selections?: EditorRange[];
  selection?: EditorRange;
}

/** exec() ile çalıştırılabilen komutlar (Obsidian'ın EditorCommandName listesi). */
const COMMANDS: Record<string, (view: EditorView) => boolean> = {
  goUp: cmd.cursorLineUp,
  goDown: cmd.cursorLineDown,
  goLeft: cmd.cursorCharLeft,
  goRight: cmd.cursorCharRight,
  goStart: cmd.cursorDocStart,
  goEnd: cmd.cursorDocEnd,
  goWordLeft: cmd.cursorGroupLeft,
  goWordRight: cmd.cursorGroupRight,
  indentMore: cmd.indentMore,
  indentLess: cmd.indentLess,
  newlineAndIndent: cmd.insertNewlineAndIndent,
  swapLineUp: cmd.moveLineUp,
  swapLineDown: cmd.moveLineDown,
  deleteLine: cmd.deleteLine,
  toggleComment: cmd.toggleComment,
  selectAll: cmd.selectAll,
  undo: cmd.undo,
  redo: cmd.redo,
};

export class Editor {
  constructor(readonly cm: EditorView) {}
  private get doc() {
    return this.cm.state.doc;
  }
  private off(pos: EditorPosition) {
    return posToOffset(this.doc, pos);
  }
  getDoc() {
    return this;
  }
  refresh() {
    this.cm.requestMeasure();
  }
  getValue() {
    return this.doc.toString();
  }
  setValue(content: string) {
    this.cm.dispatch({ changes: { from: 0, to: this.doc.length, insert: String(content) }, userEvent: 'input' });
  }
  getLine(line: number) {
    return line >= 0 && line < this.doc.lines ? this.doc.line(line + 1).text : '';
  }
  setLine(n: number, text: string) {
    if (n < 0 || n >= this.doc.lines) return;
    const l = this.doc.line(n + 1);
    this.cm.dispatch({ changes: { from: l.from, to: l.to, insert: String(text) }, userEvent: 'input' });
  }
  lineCount() {
    return this.doc.lines;
  }
  lastLine() {
    return this.doc.lines - 1;
  }
  getSelection() {
    const r = this.cm.state.selection.main;
    return this.cm.state.sliceDoc(r.from, r.to);
  }
  somethingSelected() {
    return this.cm.state.selection.ranges.some((r) => !r.empty);
  }
  getRange(from: EditorPosition, to: EditorPosition) {
    const r = rangeToOffsets(this.doc, from, to);
    return this.cm.state.sliceDoc(r.from, r.to);
  }
  replaceSelection(replacement: string, origin?: string) {
    this.cm.dispatch(this.cm.state.replaceSelection(String(replacement)), { userEvent: origin ?? 'input' });
  }
  replaceRange(replacement: string, from: EditorPosition, to?: EditorPosition, origin?: string) {
    const r = rangeToOffsets(this.doc, from, to);
    this.cm.dispatch({ changes: { from: r.from, to: r.to, insert: String(replacement) }, userEvent: origin ?? 'input' });
  }
  getCursor(which?: 'from' | 'to' | 'head' | 'anchor') {
    const r = this.cm.state.selection.main;
    return offsetToPos(this.doc, which === 'from' ? r.from : which === 'to' ? r.to : which === 'anchor' ? r.anchor : r.head);
  }
  listSelections(): EditorSelectionLike[] {
    return this.cm.state.selection.ranges.map((r) => ({ anchor: offsetToPos(this.doc, r.anchor), head: offsetToPos(this.doc, r.head) }));
  }
  setCursor(pos: EditorPosition | number, ch?: number) {
    const at = this.off(typeof pos === 'number' ? { line: pos, ch: ch ?? 0 } : pos);
    this.cm.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  }
  setSelection(anchor: EditorPosition, head?: EditorPosition) {
    this.cm.dispatch({ selection: { anchor: this.off(anchor), head: this.off(head ?? anchor) }, scrollIntoView: true });
  }
  setSelections(ranges: { anchor: EditorPosition; head?: EditorPosition }[], main?: number) {
    if (!ranges?.length) return;
    this.cm.dispatch({
      selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(this.off(r.anchor), this.off(r.head ?? r.anchor))), main ?? ranges.length - 1),
    });
  }
  focus() {
    this.cm.focus();
  }
  blur() {
    this.cm.contentDOM.blur();
  }
  hasFocus() {
    return this.cm.hasFocus;
  }
  getScrollInfo() {
    const s = this.cm.scrollDOM;
    return { top: s.scrollTop, left: s.scrollLeft, height: s.scrollHeight, width: s.scrollWidth, clientHeight: s.clientHeight, clientWidth: s.clientWidth };
  }
  scrollTo(x?: number | null, y?: number | null) {
    if (x != null) this.cm.scrollDOM.scrollLeft = x;
    if (y != null) this.cm.scrollDOM.scrollTop = y;
  }
  scrollIntoView(range: EditorRange, center?: boolean) {
    const r = rangeToOffsets(this.doc, range.from, range.to);
    this.cm.dispatch({ effects: EditorView.scrollIntoView(EditorSelection.range(r.from, r.to), { y: center ? 'center' : 'nearest' }) });
  }
  undo() {
    cmd.undo(this.cm);
  }
  redo() {
    cmd.redo(this.cm);
  }
  exec(command: string) {
    COMMANDS[command]?.(this.cm);
  }
  /** Birden çok değişikliği tek (geri alınabilir) işlemde uygular. Konumlar işlem öncesi belgeye göredir. */
  transaction(tx: EditorTransaction, origin?: string) {
    const changes: ChangeSpec[] = (tx.changes ?? []).map((c) => {
      const r = rangeToOffsets(this.doc, c.from, c.to);
      return { from: r.from, to: r.to, insert: String(c.text ?? '') };
    });
    if (tx.replaceSelection != null) {
      const spec = this.cm.state.replaceSelection(String(tx.replaceSelection));
      this.cm.dispatch(spec, { userEvent: origin ?? 'input' });
      if (!changes.length && !tx.selection && !tx.selections) return;
    }
    const change = this.cm.state.changes(changes);
    const sel = tx.selections ?? (tx.selection ? [tx.selection] : null);
    this.cm.dispatch({
      changes: change,
      // Seçim konumları değişikliklerden SONRAKİ belgeye göredir (Obsidian'daki gibi).
      selection: sel
        ? EditorSelection.create(
            sel.map((s) => {
              const doc = change.apply(this.doc);
              return EditorSelection.range(posToOffset(doc, s.from), posToOffset(doc, s.to ?? s.from));
            }),
          )
        : undefined,
      userEvent: origin ?? 'input',
    });
  }
  wordAt(pos: EditorPosition): EditorRange | null {
    return wordAt(this.doc, pos);
  }
  posToOffset(pos: EditorPosition) {
    return this.off(pos);
  }
  offsetToPos(offset: number) {
    return offsetToPos(this.doc, offset);
  }
  /** Satırları iki aşamada işler: önce her satır okunur, sonra değer dönenler için değişiklik istenir. */
  processLines<T>(read: (line: number, text: string) => T | null, write: (line: number, text: string, value: T | null) => EditorChange | void, ignoreEmpty = true) {
    const changes: EditorChange[] = [];
    for (let i = 0; i < this.doc.lines; i++) {
      const text = this.doc.line(i + 1).text;
      const value = read(i, text);
      if (ignoreEmpty && value == null) continue;
      const change = write(i, text, value);
      if (change) changes.push(change);
    }
    if (changes.length) this.transaction({ changes });
  }
  /** İmlecin ekran koordinatları (öneri pencereleri için). */
  coordsAtPos(pos: EditorPosition) {
    return this.cm.coordsAtPos(this.off(clampPos(this.doc, pos)));
  }
}

const editors = new WeakMap<EditorView, Editor>();
export function editorFor(view: EditorView): Editor {
  let ed = editors.get(view);
  if (!ed) editors.set(view, (ed = new Editor(view)));
  return ed;
}
