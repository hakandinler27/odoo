import { autocompletion, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension, type Range, Transaction } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  keymap,
  lineNumbers,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { type BlockHost, blockHandle, blockMenuAtCursor } from './blockhandle';
import { blockId, outlineKeymap } from './blocks';
import { focusMode, typewriter } from './focus';
import { foldAll, folding, noBlockFolding, unfoldAll } from './fold';
import { filterAnchors, linkContext, listBlocks, parseHeadings, splitLink } from '../shared/links.js';
import { isMediaPath } from '../shared/media.js';
import { L } from './i18n';
import { type LiveHost, livePreview, refreshLinks } from './live';
import { addProperty } from './props';
import { toggleTaskAt } from './task-edit';
import { pastedMarkdown } from './paste';
import { type FormatKind, formatSelection, selectionToolbar } from './seltoolbar';
import { slashIcons, slashMenu, type SlashHost, slashSource } from './slash';
import { toggleZoom, zoom, zoomOut } from './zoom';
import './styles/markdown-extras.css';

export interface EditorHost extends LiveHost, SlashHost, BlockHost {
  /** [[ yazınca önerilecek notlar */
  completions(): { label: string; detail: string; insert?: string }[];
  /** [[Not# / [[Not#^ yazınca önerilecek başlıklar ve kimlikli bloklar; target bağlantının not kısmı ('' = bu not). */
  anchors(target: string): Promise<Anchors | null>;
  /** Yapıştırılan/bırakılan dosyaları kasaya kaydeder, eklenecek metni döndürür. */
  attach(files: File[], pasted: boolean): Promise<string>;
  /** Dosya ağacından sürüklenen not için bağlantı metni. */
  linkFor(path: string): string;
  resolve(target: string): string | null;
  onChange(): void;
}

export interface Anchors {
  headings: { text: string; level: number }[];
  blocks: { id: string; text: string }[];
}

/**
 * Dışarıdan (Obsidian uyumluluk katmanı) eklenen CodeMirror uzantıları: bütün editörlerde ortak bir
 * bölmede durur; liste değişince açık editörlerin hepsi yeniden yapılandırılır.
 */
const extraSlot = new Compartment();
let extraExtensions: Extension[] = [];
const editorViews = new Set<EditorView>();
export function setExtraExtensions(extensions: Extension[]) {
  extraExtensions = extensions;
  for (const view of editorViews) view.dispatch({ effects: extraSlot.reconfigure(extraExtensions) });
}

export const NOTE_DRAG_TYPE = 'application/x-defter-path';
const isAttachable = (f: File) => f.type.startsWith('image/') || isMediaPath(f.name);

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
  // Kod bloklarındaki (ve frontmatter'daki) dil öğeleri; renkler styles/markdown-extras.css'te tanımlıdır.
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--hl-keyword)' },
  { tag: [t.string, t.special(t.string), t.character, t.attributeValue], color: 'var(--hl-string)' },
  { tag: [t.regexp, t.escape], color: 'var(--hl-regexp)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: 'var(--hl-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName, t.labelName], color: 'var(--hl-function)' },
  { tag: [t.definition(t.variableName), t.special(t.variableName), t.self], color: 'var(--hl-variable)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.name)], color: 'var(--hl-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--hl-property)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--hl-tag)' },
  { tag: [t.operator, t.derefOperator, t.definitionOperator], color: 'var(--hl-operator)' },
  { tag: t.inserted, color: 'var(--hl-inserted)' },
  { tag: [t.deleted, t.invalid], color: 'var(--hl-deleted)' },
]);

/** Kod bloğu satırları: iç içe dil ayrıştırması eşaralıklı yazıyı parçalamasın diye satır sınıfı verilir. */
const codeBlockLine = Decoration.line({ class: 'cm-code-line', attributes: { spellcheck: 'false' } });
function codeLines(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const out: Range<Decoration>[] = [];
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'FencedCode' && node.name !== 'CodeBlock') return undefined;
        const end = Math.min(node.to, to);
        for (let pos = Math.max(node.from, from); pos <= end; ) {
          const line = doc.lineAt(pos);
          if (line.from > last) out.push(codeBlockLine.range((last = line.from)));
          pos = line.to + 1;
        }
        return false;
      },
    });
  }
  return Decoration.set(out);
}
const codeLinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = codeLines(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = codeLines(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

function linkAt(state: EditorState, pos: number): string | null {
  for (let n: { name: string; parent: any } | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name.includes('Code')) return null;
  }
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(WIKILINK)) {
    const from = line.from + m.index;
    if (pos >= from && pos <= from + m[0].length) return m[1].split('|')[0].trim() || null;
  }
  return null;
}

/** İki metin arasında değişen tek aralık (ortak baş ve son dışarıda kalır). */
function changedRange(old: string, text: string) {
  let from = 0;
  const max = Math.min(old.length, text.length);
  while (from < max && old.charCodeAt(from) === text.charCodeAt(from)) from++;
  let end = 0;
  while (end < max - from && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
  return { from, to: old.length - end, insert: text.slice(from, text.length - end) };
}

/** Ayarlardan gelen editör seçenekleri. */
export interface EditorOptions {
  lineNumbers: boolean;
  spellcheck: boolean;
  slashMenu: boolean;
  blockHandle: boolean;
  selectionToolbar: boolean;
  focusMode: boolean;
  typewriter: boolean;
}

/** CodeMirror'ın kendi metinleri (arama çubuğu, satıra git, ekran okuyucu bildirimleri). */
const phrases = EditorState.phrases.of({
  Find: L('Bul'),
  Replace: L('Değiştir'),
  next: L('Sonraki'),
  previous: L('Önceki'),
  all: L('Tümü'),
  'match case': L('Büyük/küçük harf duyarlı'),
  regexp: L('Düzenli ifade'),
  'by word': L('Tam kelime'),
  replace: L('Değiştir'),
  'replace all': L('Tümünü değiştir'),
  close: L('Kapat'),
  'Go to line': L('Satıra git'),
  go: L('Git'),
  'current match': L('Geçerli eşleşme'),
  'on line': L('satır@@bildirim'),
  'replaced $ matches': L('$ eşleşme değiştirildi'),
  'replaced match on line $': L('$. satırdaki eşleşme değiştirildi'),
  'folded code': L('Katlanmış bölüm'),
  unfold: L('Aç@@katlama'),
  'Folded lines': L('Katlanan satırlar'),
  'Unfolded lines': L('Açılan satırlar'),
  to: L('–@@satır aralığı'),
  Completions: L('Öneriler'),
  'Selection deleted': L('Seçim silindi'),
  'Control character': L('Denetim karakteri'),
});

/** private: şifreli not editörü. Eklentilerin editör uzantıları takılmaz, yazım denetimi ve otomatik düzeltme kapalıdır. */
export function createEditor(parent: HTMLElement, host: EditorHost, { private: secret = false } = {}) {
  const extras = () => (secret ? [] : extraExtensions);
  let silent = false;
  const linkDecorator = new MatchDecorator({
    regexp: WIKILINK,
    decorate: (add, from, to, m, view) => {
      // Kod bloklarındaki ve satır içi koddaki [[...]] bağlantı değildir.
      for (let n: { name: string; parent: any } | null = syntaxTree(view.state).resolveInner(from, 1); n; n = n.parent) {
        if (n.name.includes('Code')) return;
      }
      const target = splitLink(m[1]).target;
      const missing = target && !host.resolve(target);
      add(from, to, Decoration.mark({ class: 'cm-wikilink' + (missing ? ' cm-wikilink-missing' : '') }));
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

  const complete = async (ctx: CompletionContext) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const link = linkContext(line.text.slice(0, ctx.pos - line.from));
    if (!link) return null;
    const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]';
    const from = line.from + link.from;
    if (link.kind === 'note') {
      return {
        from,
        validFor: /^[^\[\]|#\n]*$/,
        options: host.completions().map((n) => ({
          label: n.label,
          detail: n.detail,
          apply: (n.insert ?? n.label) + (closed ? '' : ']]'),
        })),
      };
    }
    // [[Not#başlık ya da [[Not#^blok. Hedef boşsa düzenlenen notun o anki metni kullanılır.
    let anchors: Anchors | null;
    if (link.target) anchors = await host.anchors(link.target).catch(() => null);
    else {
      const text = ctx.state.doc.toString();
      anchors = { headings: parseHeadings(text), blocks: listBlocks(text) };
    }
    if (!anchors || ctx.aborted) return null;
    const end = closed ? '' : ']]';
    // Türkçe İ/ı için süzmeyi kendimiz yaparız; validFor olmadığından her tuşta yeniden sorulur.
    const options =
      link.kind === 'block'
        ? filterAnchors(anchors.blocks, link.query).map((b) => ({
            label: b.id,
            detail: b.text.length > 60 ? b.text.slice(0, 60) + '…' : b.text,
            apply: b.id + end,
          }))
        : filterAnchors(anchors.headings, link.query).map((hd) => ({
            label: hd.text,
            detail: 'H' + hd.level,
            apply: hd.text + end,
          }));
    return { from, filter: false, options };
  };

  const liveExtension = livePreview(host);
  const liveSlot = new Compartment();
  let live = false;
  // Ayarlardan gelen seçenekler: satır numaraları yalnız ham (kaynak) görünümde gösterilir.
  const optionSlot = new Compartment();
  let options: EditorOptions = { lineNumbers: false, spellcheck: false, slashMenu: false, blockHandle: false, selectionToolbar: false, focusMode: false, typewriter: false };
  const optionExtension = () => [
    options.lineNumbers && !live ? lineNumbers() : [],
    EditorView.contentAttributes.of({ spellcheck: options.spellcheck && !secret ? 'true' : 'false', ...(secret && { autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off' }) }),
    options.blockHandle ? blockHandle(host) : [],
    options.selectionToolbar && live ? selectionToolbar() : [],
    options.focusMode ? focusMode() : [],
    options.typewriter ? typewriter() : [],
  ];
  const slots = () => [liveSlot.reconfigure(live ? liveExtension : []), optionSlot.reconfigure(optionExtension()), extraSlot.reconfigure(extras())];

  const base = [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    // Kod bloklarının içi kendi diliyle renklendirilir (dil ayrıştırıcıları ihtiyaç olunca yüklenir).
    yamlFrontmatter({ content: markdown({ base: markdownLanguage, codeLanguages: languages, extensions: noBlockFolding }) }),
    syntaxHighlighting(highlight),
    codeLinePlugin,
    folding(),
    highlightSelectionMatches(),
    search({ top: true }),
    phrases,
    zoom(),
    slashMenu(),
    autocompletion({ override: [complete, slashSource(host, () => options.slashMenu)], icons: false, addToOptions: [slashIcons] }),
    decorate(linkDecorator, true),
    decorate(tagDecorator, false),
    keymap.of([
      {
        key: 'Mod-Enter',
        run: (view) => {
          const target = linkAt(view.state, view.state.selection.main.head);
          if (target) host.openLink(target, false);
          return !!target;
        },
      },
      ...completionKeymap,
      ...outlineKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
      indentWithTab,
    ]),
    EditorView.domEventHandlers({
      paste(e, view) {
        // Tarayıcıdan gelen biçimli metin Markdown'a çevrilir (src/paste.ts).
        const markdown = !view.state.readOnly && e.clipboardData ? pastedMarkdown(e.clipboardData, view) : null;
        if (markdown) {
          e.preventDefault();
          view.dispatch(view.state.replaceSelection(markdown), { userEvent: 'input.paste', scrollIntoView: true });
          return true;
        }
        const files = [...(e.clipboardData?.files ?? [])].filter(isAttachable);
        if (!files.length) return false;
        e.preventDefault();
        void host.attach(files, true).then((text) => {
          if (text) view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste' });
        });
        return true;
      },
      dragover(e) {
        const types = e.dataTransfer?.types ?? [];
        if (types.includes('Files') || types.includes(NOTE_DRAG_TYPE)) e.preventDefault();
        return false;
      },
      drop(e, view) {
        const dt = e.dataTransfer;
        const notePath = dt?.getData(NOTE_DRAG_TYPE);
        const files = [...(dt?.files ?? [])].filter(isAttachable);
        if (!notePath && !files.length) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
        const insert = (text: string) => {
          if (!text) return;
          const at = Math.min(pos, view.state.doc.length);
          view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.drop' });
          view.focus();
        };
        if (notePath) insert(host.linkFor(notePath));
        else void host.attach(files, false).then(insert);
        return true;
      },
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        // Canlı önizlemenin işlenmiş bağlantıları kendi işleyicisine kalır (Ctrl: yeni sekme, Alt: sağdaki bölme).
        if ((e.target as HTMLElement).closest('.cm-live-link')) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const target = pos == null ? null : linkAt(view.state, pos);
        if (!target) return false;
        e.preventDefault();
        host.openLink(target, e.shiftKey);
        return true;
      },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent) host.onChange();
    }),
  ];

  const makeState = (doc: string) =>
    EditorState.create({ doc, extensions: [...base, liveSlot.of(live ? liveExtension : []), optionSlot.of(optionExtension()), extraSlot.of(extras())] });
  const view = new EditorView({ parent, state: makeState('') });
  if (!secret) editorViews.add(view);

  return {
    /** CodeMirror görünümü (uyumluluk katmanındaki Editor sarmalayıcısı için). */
    cm: view,
    /** Yeni bir not yükler (geri alma geçmişi sıfırlanır). */
    load(text: string) {
      view.setState(makeState(text));
      view.scrollDOM.scrollTop = 0;
    },
    /** Disk değişikliğini imleci (ve yakınlaşmayı) koruyarak uygular: yalnız değişen aralık yazılır. */
    replace(text: string) {
      silent = true;
      view.dispatch({ changes: changedRange(view.state.doc.toString(), text) });
      silent = false;
    },
    /**
     * Aynı not öteki bölmede değiştiğinde farkı uygular: yalnız değişen aralık yazılır ki imleç
     * yerinde kalsın; değişiklik bildirilmez ve bu bölmenin geri alma geçmişine girmez.
     */
    sync(text: string) {
      const old = view.state.doc.toString();
      if (old === text) return;
      silent = true;
      view.dispatch({
        changes: changedRange(old, text),
        annotations: Transaction.addToHistory.of(false),
      });
      silent = false;
    },
    /**
     * Bütün metni geri alınabilir tek bir düzenleme olarak değiştirir (dosya kurtarma). `replace`in
     * tersine değişiklik bildirilir; yani normal otomatik kayıt yolundan geçer. Yalnız değişen aralık
     * yazılır ki imleç ve kaydırma olabildiğince yerinde kalsın. focus: false odağa dokunmaz (tablo görünümü).
     */
    setText(text: string, focus = true) {
      const old = view.state.doc.toString();
      if (old === text) return;
      view.dispatch({
        changes: changedRange(old, text),
        userEvent: 'input',
      });
      if (focus) view.focus();
    },
    /** Editörü söker (bölme kapanırken). */
    destroy: () => view.destroy(),
    text: () => view.state.doc.toString(),
    /** Seçili metin (seçim yoksa boş). */
    selection: () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    /** İmlecin olduğu yere metin ekler (şablonlar). */
    insert(text: string) {
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input' });
      view.focus();
    },
    /** Sekme değiştirirken geri alma geçmişi ve imleçle birlikte saklanacak durum. */
    state: () => view.state,
    scrollTop: () => view.scrollDOM.scrollTop,
    restore(state: EditorState, scrollTop: number) {
      view.setState(state);
      view.dispatch({ effects: slots() });
      requestAnimationFrame(() => (view.scrollDOM.scrollTop = scrollTop));
    },
    /**
     * Başka bir editörün (bölmenin) sakladığı durumu devralır: metin, imleç ve geri alma geçmişi taşınır.
     * Durum doğrudan yüklenemez, çünkü uzantıları (değişiklik bildirimi dahil) öteki editöre bağlıdır.
     */
    adopt(state: EditorState, scrollTop: number) {
      const json = state.toJSON({ history: historyField });
      const extensions = [...base, liveSlot.of(live ? liveExtension : []), optionSlot.of(optionExtension())];
      view.setState(EditorState.fromJSON(json, { extensions }, { history: historyField }));
      requestAnimationFrame(() => (view.scrollDOM.scrollTop = scrollTop));
    },
    setLive(on: boolean) {
      live = on;
      view.dispatch({ effects: slots() });
    },
    /** Ayarlardaki editör seçeneklerini uygular (açık not ve geri alma geçmişi korunur). */
    configure(next: Partial<EditorOptions>) {
      options = { ...options, ...next };
      view.dispatch({ effects: optionSlot.reconfigure(optionExtension()) });
    },
    focus: () => view.focus(),
    /** Bütün başlık bölümlerini ve listeleri katlar / açar. */
    foldAll: () => foldAll(view),
    unfoldAll: () => unfoldAll(view),
    /** Yeni oluşturulan notlarda yazmaya hazır olmak için imleci sona koyar. */
    focusEnd() {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
    },
    refreshLinks: () => view.dispatch({ effects: refreshLinks.of(null) }),
    /** Özellikler panelinde yeni bir satır açar; frontmatter yoksa oluşturur. */
    addProperty: () => addProperty(view),
    /** Önizlemedeki görev kutusuna tıklanınca kaynak satırı tamamlar / geri açar (tarih ve tekrar için: task-edit.ts). */
    toggleTask: (line: number) => void toggleTaskAt(view, line + 1),
    /** Kaydırma oranını (0-1) bildirir. */
    onScroll(cb: (ratio: number) => void) {
      view.scrollDOM.addEventListener('scroll', () => {
        const max = view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight;
        cb(max > 0 ? view.scrollDOM.scrollTop / max : 0);
      });
    },
    /** İmlecin (ya da verilen satırın) bloğunun kimliği; yoksa yeni bir kimlik ekler. Başlık ve boş satırda null. */
    blockId: (line?: number): string | null => blockId(view, line),
    /** İmlecin olduğu başlık bölümüne / liste öğesine yakınlaşır ya da geri çıkar; yakınlaşacak blok yoksa false. */
    toggleZoom: () => toggleZoom(view),
    zoomOut: () => zoomOut(view),
    /** İmlecin olduğu bloğun menüsü (tutamağın klavye karşılığı). */
    blockMenu: () => blockMenuAtCursor(view, host),
    format: (kind: FormatKind) => formatSelection(view, kind),
    gotoLine(line: number) {
      const l = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
    },
  };
}
