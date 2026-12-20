import { autocompletion, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState, StateEffect } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  keymap,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { splitLink } from '../shared/links.js';

export interface EditorHost {
  /** [[ yazınca önerilecek notlar */
  completions(): { label: string; detail: string }[];
  resolve(target: string): string | null;
  openLink(target: string): void;
  onChange(): void;
}

const WIKILINK = /!?\[\[([^\[\]\n]+?)\]\]/g;
const TAG = /(?<=^|\s)#(?!\d+(?:\s|$))[\p{L}\p{N}_][\p{L}\p{N}_/-]*/gu;

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.5em', fontWeight: '700' },
  { tag: t.heading2, fontSize: '1.3em', fontWeight: '700' },
  { tag: t.heading3, fontSize: '1.15em', fontWeight: '700' },
  { tag: t.heading, fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--accent)' },
  { tag: t.url, color: 'var(--muted)' },
  { tag: t.monospace, fontFamily: 'var(--mono)', fontSize: '0.88em' },
  { tag: t.quote, color: 'var(--muted)' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--muted)' },
]);

const refreshLinks = StateEffect.define<null>();

function linkAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(WIKILINK)) {
    const from = line.from + m.index;
    if (pos >= from && pos <= from + m[0].length) return splitLink(m[1]).target || null;
  }
  return null;
}

export function createEditor(parent: HTMLElement, host: EditorHost) {
  let silent = false;
  const linkDecorator = new MatchDecorator({
    regexp: WIKILINK,
    decoration: (m) => {
      const target = splitLink(m[1]).target;
      const missing = target && !host.resolve(target);
      return Decoration.mark({ class: 'cm-wikilink' + (missing ? ' cm-wikilink-missing' : '') });
    },
  });
  const tagDecorator = new MatchDecorator({ regexp: TAG, decoration: Decoration.mark({ class: 'cm-tag' }) });

  const decorate = (decorator: MatchDecorator, refreshable: boolean) =>
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = decorator.createDeco(view);
        }
        update(u: ViewUpdate) {
          const forced = refreshable && u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinks)));
          this.decorations = forced ? decorator.createDeco(u.view) : decorator.updateDeco(u, this.decorations);
        }
      },
      { decorations: (v) => v.decorations },
    );

  const complete = (ctx: CompletionContext) => {
    const m = ctx.matchBefore(/\[\[[^\[\]|#\n]*/);
    if (!m) return null;
    const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]';
    return {
      from: m.from + 2,
      validFor: /^[^\[\]|#\n]*$/,
      options: host.completions().map((n) => ({
        label: n.label,
        detail: n.detail,
        apply: n.label + (closed ? '' : ']]'),
      })),
    };
  };

  const extensions = [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(highlight),
    highlightSelectionMatches(),
    search({ top: true }),
    autocompletion({ override: [complete], icons: false }),
    decorate(linkDecorator, true),
    decorate(tagDecorator, false),
    keymap.of([
      {
        key: 'Mod-Enter',
        run: (view) => {
          const target = linkAt(view.state, view.state.selection.main.head);
          if (target) host.openLink(target);
          return !!target;
        },
      },
      ...completionKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
      indentWithTab,
    ]),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const target = pos == null ? null : linkAt(view.state, pos);
        if (!target) return false;
        e.preventDefault();
        host.openLink(target);
        return true;
      },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent) host.onChange();
    }),
  ];

  const view = new EditorView({ parent, state: EditorState.create({ doc: '', extensions }) });

  return {
    /** Yeni bir not yükler (geri alma geçmişi sıfırlanır). */
    load(text: string) {
      view.setState(EditorState.create({ doc: text, extensions }));
      view.scrollDOM.scrollTop = 0;
    },
    /** Disk değişikliğini imleci koruyarak uygular. */
    replace(text: string) {
      const head = Math.min(view.state.selection.main.head, text.length);
      silent = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head } });
      silent = false;
    },
    text: () => view.state.doc.toString(),
    focus: () => view.focus(),
    refreshLinks: () => view.dispatch({ effects: refreshLinks.of(null) }),
    /** Önizlemedeki görev kutusuna tıklanınca kaynak satırdaki [ ] / [x] işaretini değiştirir. */
    toggleTask(line: number) {
      if (line < 0 || line >= view.state.doc.lines) return;
      const l = view.state.doc.line(line + 1);
      const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(l.text);
      if (!m) return;
      const at = l.from + m[1].length;
      view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
    },
    /** Kaydırma oranını (0-1) bildirir. */
    onScroll(cb: (ratio: number) => void) {
      view.scrollDOM.addEventListener('scroll', () => {
        const max = view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight;
        cb(max > 0 ? view.scrollDOM.scrollTop / max : 0);
      });
    },
    gotoLine(line: number) {
      const l = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
    },
  };
}
