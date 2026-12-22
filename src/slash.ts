// Eğik çizgi menüsü: `/` yazınca açılan, süzülebilir blok ekleme listesi. CodeMirror'ın öneri penceresini
// kullanır; ne zaman açılacağı ve satırın nasıl değişeceği shared/slash.js içindedir.
import {
  closeCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  completionStatus,
  currentCompletions,
  pickedCompletion,
  startCompletion,
} from '@codemirror/autocomplete';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, Prec, StateEffect, StateField, type TransactionSpec } from '@codemirror/state';
import { type EditorView, keymap } from '@codemirror/view';
import { filterSlash, SLASH_COMMANDS, slashContext, slashEdit } from '../shared/slash.js';
import { linkContext } from '../shared/links.js';
import { blocksOf } from './blocks';
import { focusFirstCell } from './table';
import { TABLE_STARTERS } from './tableview';

export interface SlashHost {
  /** Bugünün tarihi ve saat, eklenecek biçimde. */
  now(): { date: string; time: string };
  /** Seçilen dosyaları kasaya kaydedip eklenecek metni döndürür. */
  attach(files: File[], pasted: boolean): Promise<string>;
  /** Şablon seçtirip imlecin olduğu yere ekler. */
  insertTemplate(): void;
}
type SlashCommand = (typeof SLASH_COMMANDS)[number];
type SlashCompletion = Completion & { slash: SlashCommand };

const ICONS: Record<string, string> = {
  bullet: '<circle cx="5" cy="7" r="1.4"/><circle cx="5" cy="17" r="1.4"/><path d="M10 7h10M10 17h10"/>',
  ordered: '<path d="M4 5l1.6-1v6M3.6 14.5c1.6-1.4 3.2.2 1.8 1.7L3.6 18.5h3M11 7h9M11 17h9"/>',
  task: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l3 3 5-6"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M12 4v16"/>',
  callout: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.1"/>',
  code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>',
  math: '<path d="M18 5H7l6 7-6 7h11"/>',
  diagram: '<rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v8.5H14"/>',
  divider: '<path d="M3 12h18M8 6h8M8 18h8" opacity=".9"/>',
  quote: '<path d="M5 5v14M10 8h10M10 12h10M10 16h6"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7L12 17"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  time: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  template: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  database: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
};
/** Komutun simgesi; başlıklarda düzey yazılır. */
export function blockIcon(name: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'block-icon';
  if (/^h\d$/.test(name)) el.textContent = name.toUpperCase();
  else if (name === 'paragraph') el.textContent = 'T';
  else el.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`;
  return el;
}

/** Esc ile kapatılan menünün `/` konumu: aynı yerde yazmayı sürdürmek menüyü yeniden açmaz. */
const dismiss = StateEffect.define<number>();
const dismissed = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    if (value != null) {
      value = tr.changes.mapPos(value, 1);
      if (tr.newDoc.sliceString(value, value + 1) !== '/') value = null;
    }
    for (const e of tr.effects) if (e.is(dismiss)) value = e.value;
    return value;
  },
});

/** İmlecin solundaki menü komutu; kod, matematik, frontmatter ve ham tablo içinde null. */
function contextAt(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  const ctx = slashContext(line.text.slice(0, pos - line.from));
  if (!ctx || linkContext(line.text.slice(0, pos - line.from))) return null;
  const from = line.from + ctx.from;
  for (let n: { name: string; parent: any } | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (/Code|Table|URL|HTML|Comment/.test(n.name)) return null;
  }
  const doc = blocksOf(state);
  const type = doc.blocks[doc.owner[line.number - 1]]?.type;
  if (doc.verbatim[line.number - 1] || type === 'table' || type === 'frontmatter') return null;
  return { from, query: ctx.query, line };
}

const spec = (extra: TransactionSpec, completion: Completion): TransactionSpec => ({
  ...extra,
  userEvent: 'input.complete',
  annotations: [pickedCompletion.of(completion), isolateHistory.of('full')],
  scrollIntoView: true,
});

function pickImage(view: EditorView, host: SlashHost) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.onchange = async () => {
    const text = await host.attach([...(input.files ?? [])], false);
    if (text && view.dom.isConnected) view.dispatch(view.state.replaceSelection(text), { userEvent: 'input' });
    view.focus();
  };
  input.click();
}

function run(view: EditorView, host: SlashHost, completion: Completion, id: string, from: number, to: number) {
  const { state } = view;
  const inline = (insert: string) => view.dispatch(spec({ changes: { from, to, insert }, selection: { anchor: from + insert.length } }, completion));
  switch (id) {
    case 'date': return inline(host.now().date);
    case 'time': return inline(host.now().time);
    case 'link': return inline('[['), void startCompletion(view);
    case 'template': return inline(''), host.insertTemplate();
    case 'image': return inline(''), pickImage(view, host);
  }
  const line = state.doc.lineAt(from);
  const near = (n: number) => (n >= 1 && n <= state.doc.lines ? state.doc.line(n).text : null);
  const edit = slashEdit({ id, line: line.text, from: from - line.from, to: to - line.from, prev: near(line.number - 1), next: near(line.number + 1), starter: TABLE_STARTERS[0].text });
  if (!edit) return;
  const live = id === 'table' && view.dom.closest('.mode-live') != null;
  // Canlı önizlemede tablo hemen işlenmiş gösterilir ve ilk hücresi düzenlenir; imleç bunun için altına konur.
  const insert = live && line.number === state.doc.lines ? edit.insert + '\n' : edit.insert;
  view.dispatch(
    spec(
      {
        changes: { from: line.from, to: line.to, insert },
        selection: live ? { anchor: line.from + insert.length } : { anchor: line.from + edit.anchor, head: line.from + edit.head },
      },
      completion,
    ),
  );
  if (live) requestAnimationFrame(() => focusFirstCell(view, line.from + edit.anchor));
}

/** Öneri kaynağı (editor.ts'teki `[[` tamamlamasının yanında çalışır). */
export function slashSource(host: SlashHost, enabled: () => boolean) {
  return (ctx: CompletionContext): CompletionResult | null => {
    if (!enabled()) return null;
    const at = contextAt(ctx.state, ctx.pos);
    if (!at || ctx.state.field(dismissed, false) === at.from) return null;
    // Alıntı satırında blok komutları alıntıyı bozardı; yalnız metin ekleyenler gösterilir.
    const quoted = /^\s*>/.test(at.line.text);
    const options = filterSlash(at.query, quoted ? SLASH_COMMANDS.filter((c) => c.inline) : SLASH_COMMANDS).map(
      (c): SlashCompletion => ({
        label: c.label,
        detail: c.hint,
        slash: c,
        apply: (view, completion, from, to) => run(view, host, completion, c.id, from, to),
      }),
    );
    return options.length ? { from: at.from, filter: false, options } : null;
  };
}

/** Menü satırlarına simge ekleyen autocompletion seçeneği. */
export const slashIcons = {
  position: 20,
  render: (completion: Completion) => {
    const slash = (completion as Partial<SlashCompletion>).slash;
    return slash ? blockIcon(slash.icon) : null;
  },
};

/** autocompletion() uzantısından önce gelmelidir (Esc'i ondan önce görmek için). */
export const slashMenu = (): Extension => [
  dismissed,
  Prec.highest(
    keymap.of([
      {
        key: 'Escape',
        run(view) {
          if (!completionStatus(view.state) || !(currentCompletions(view.state)[0] as Partial<SlashCompletion> | undefined)?.slash) return false;
          const at = contextAt(view.state, view.state.selection.main.head);
          if (at) view.dispatch({ effects: dismiss.of(at.from) });
          return closeCompletion(view);
        },
      },
    ]),
  ),
];
