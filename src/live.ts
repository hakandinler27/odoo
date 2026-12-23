// Canlı önizleme: imlecin bulunmadığı satırlarda Markdown işaretlerini gizler,
// bağlantıları, görev kutularını ve görselleri editörün içinde işlenmiş gösterir.
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, type Range, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { commentRanges, FOOTNOTE_DEF_RE, FOOTNOTE_REF_RE, HIGHLIGHT_RE } from '../shared/extras.js';
import { BLOCK_ID_RE, splitLink } from '../shared/links.js';
import { isTaskLang, parseTaskLine, taskChip } from '../shared/tasks.js';
import { CALLOUT_RE, calloutKind } from './callouts';
import { L } from './i18n';
import { propsPanel } from './props';
import { INLINE_MATH_RE, mathHtml, renderDiagram } from './rich';
import './styles/table-fold.css';
import { TableWidget } from './table';
import { chipDom, toggleTaskAt } from './task-edit';

export interface LiveHost {
  /** Gösterilebilir bir görselse adresini, değilse null döndürür. */
  imageUrl(target: string): string | null;
  /** Ses/video/PDF gömmesi (`![[klip.mp4|400]]`, `![[belge.pdf#page=3]]`); gömülemiyorsa null. size: `|` sonrası. */
  mediaEmbed(target: string, size: string): { key: string; dom(): HTMLElement } | null;
  /** inSide: Alt ile tıklandıysa bağlantı yan panelde açılır. */
  openLink(target: string, newTab: boolean, inSide?: boolean): void;
  openUrl(href: string, newTab: boolean): void;
  /** Not gömme (`![[Not]]`): hedef gömülebilir bir notsa içeriğini verilen öğeye doldurur. */
  canEmbed(target: string): boolean;
  fillEmbed(el: HTMLElement, raw: string): Promise<void>;
  /** Kasa her değiştiğinde artar; gömülü içeriğin yenilenmesini sağlar. */
  embedVersion(): number;
  /** Tablo hücreleri için satır içi Markdown -> HTML. */
  renderInline(source: string): string;
  /** Eklentilerin kaydettiği kod bloğu dili için çizim işlevi (yoksa null). */
  codeBlock(lang: string): ((el: HTMLElement, source: string) => unknown) | null;
  /** İşlenmiş içerikteki bağlantı/etiket tıklamaları. */
  onRenderedClick(e: MouseEvent): void;
}

/** Bağlantı durumları (var/yok, görsel yolları) değiştiğinde süslemeleri yeniden kurdurur. */
export const refreshLinks = StateEffect.define<null>();

const WIKILINK = /!?\[\[([^\[\]\n]+?)\]\]/g;
const hide = Decoration.replace({});
const codeLine = Decoration.line({ class: 'cm-codeblock' });
const quoteLine = Decoration.line({ class: 'cm-live-quote' });
const inlineCode = Decoration.mark({ class: 'cm-inline-code' });
const taskDone = Decoration.mark({ class: 'cm-task-done' });
const frontmatterLine = Decoration.line({ class: 'cm-frontmatter' });
const highlightMark = Decoration.mark({ class: 'cm-highlight' });
const commentMark = Decoration.mark({ class: 'cm-comment' });
const footnoteRef = Decoration.mark({ class: 'cm-footnote-ref' });
const footnoteDef = Decoration.mark({ class: 'cm-footnote-def' });

/** `%%yorum%%` aralıkları (belge başına bir kez hesaplanır). */
const commentCache = new WeakMap<Text, [number, number][]>();
function comments(doc: Text) {
  let out = commentCache.get(doc);
  if (!out) commentCache.set(doc, (out = commentRanges(doc.toString())));
  return out;
}

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-live-bullet';
    el.textContent = '•';
    return el;
  }
}

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: Checkbox) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-live-task';
    box.checked = this.checked;
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(box);
      toggleTaskAt(view, view.state.doc.lineAt(pos).number);
    });
    return box;
  }
}

/** Görev alanı (tarih, öncelik, tekrar…) rozeti. */
class TaskChip extends WidgetType {
  constructor(readonly chip: ReturnType<typeof taskChip>) {
    super();
  }
  eq(other: TaskChip) {
    return other.chip.title === this.chip.title && other.chip.cls === this.chip.cls;
  }
  toDOM() {
    return chipDom(this.chip);
  }
  ignoreEvent() {
    return false; // Tıklamak imleci satıra koyar; satır ham hâliyle açılır.
  }
}

class Image extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(other: Image) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM() {
    const img = document.createElement('img');
    img.className = 'cm-live-img';
    img.src = this.src;
    img.alt = this.alt;
    img.title = this.alt;
    return img;
  }
}

/** Ses, video ve PDF gömmeleri; içeriği uygulama (fileview.ts) üretir. */
class Media extends WidgetType {
  constructor(readonly spec: { key: string; dom(): HTMLElement }) {
    super();
  }
  eq(other: Media) {
    return other.spec.key === this.spec.key;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-media';
    // Oynatıcıya tıklamak imleci satıra taşımaz; kaynak satırı düzenlemek için küçük bir düğme.
    const edit = document.createElement('button');
    edit.className = 'embed-edit';
    edit.textContent = '✎';
    edit.title = L('Gömme satırını düzenle');
    edit.onmousedown = (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    };
    el.append(this.spec.dom(), edit);
    return el;
  }
}

class Embed extends WidgetType {
  constructor(
    readonly raw: string,
    readonly version: number,
    readonly host: LiveHost,
  ) {
    super();
  }
  eq(other: Embed) {
    return other.raw === this.raw && other.version === this.version;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'embed cm-embed';
    // Gömülü içerik tıklanınca imleç satıra gitmez; kaynak satırı düzenlemek için küçük bir düğme.
    const edit = document.createElement('button');
    edit.className = 'embed-edit';
    edit.textContent = '✎';
    edit.title = L('Gömme satırını düzenle');
    edit.onmousedown = (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    };
    void this.host.fillEmbed(el, this.raw).then(() => {
      el.append(edit);
      view.requestMeasure();
    });
    return el;
  }
}

class CalloutTitle extends WidgetType {
  constructor(readonly title: string) {
    super();
  }
  eq(other: CalloutTitle) {
    return other.title === this.title;
  }
  toDOM() {
    const el = document.createElement('span');
    el.textContent = this.title;
    return el;
  }
}

/** Katlanabilir bilgi kutusunun (`[!tür]-` / `[!tür]+`) başlığındaki ok; tıklanınca gövde gizlenir/açılır. */
class CalloutFold extends WidgetType {
  constructor(readonly collapsed: boolean) {
    super();
  }
  eq(other: CalloutFold) {
    return other.collapsed === this.collapsed;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-callout-fold' + (this.collapsed ? ' cm-callout-fold-closed' : '');
    el.dataset.fold = this.collapsed ? 'closed' : 'open';
    el.title = this.collapsed ? L('Aç@@katlama') : L('Katla');
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      view.dispatch({ effects: toggleCallout.of(view.state.doc.lineAt(view.posAtDOM(el)).from) });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class MathInline extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display = false,
  ) {
    super();
  }
  eq(other: MathInline) {
    return other.tex === this.tex && other.display === this.display;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-live-math';
    el.innerHTML = mathHtml(this.tex, this.display);
    return el;
  }
}

class Rule extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-live-hr';
    return el;
  }
}

function build(view: EditorView, host: LiveHost): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const tree = syntaxTree(state);
  const out: Range<Decoration>[] = [];

  // İmlecin (ya da seçimin) dokunduğu satırlar ham Markdown olarak kalır.
  // Editör odakta değilken (not yeni açıldığında) hiçbir satır açılmaz.
  const reveal = new Set<number>();
  for (const r of view.hasFocus ? state.selection.ranges : []) {
    for (let n = doc.lineAt(r.from).number, end = doc.lineAt(r.to).number; n <= end; n++) reveal.add(n);
  }
  const shown = (pos: number) => reveal.has(doc.lineAt(pos).number);
  const hideRange = (from: number, to: number) => from < to && out.push(hide.range(from, to));
  const withSpace = (to: number) => (doc.sliceString(to, to + 1) === ' ' ? to + 1 : to);
  const inCode = (pos: number) => {
    for (let n: { name: string; parent: any } | null = tree.resolveInner(pos, 1); n; n = n.parent) {
      if (n.name.includes('Code')) return true;
    }
    return false;
  };

  // Bağlantı ve matematik aralıkları: içlerindeki `*`, `_` gibi işaretlere dokunulmaz.
  const wikilinks: [number, number][] = [];
  // Gizlenen gövde görünür aralığı böler; aynı kutunun oku iki kez eklenmesin.
  const foldMarked = new Set<number>();
  const overlaps = (from: number, to: number) => wikilinks.some(([a, b]) => from < b && to > a);
  const blocks = mathBlocks(state);
  const mathLine = Decoration.line({ class: 'cm-codeblock' });
  // Yorumlar gizlenmez (düzenlenebilir kalsın diye) ama soluk gösterilir; içlerindeki işaretlere dokunulmaz.
  const hidden = comments(doc);
  const inComment = (pos: number) => hidden.some(([a, b]) => pos >= a && pos < b);
  for (const [a, b] of hidden) wikilinks.push([a, b]);

  for (const { from, to } of view.visibleRanges) {
    for (const [a, b] of hidden) {
      if (a < to && b > from) out.push(commentMark.range(Math.max(a, from), Math.min(b, to)));
    }
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const block = blocks.find((b) => line.from >= b.from && line.from <= b.to);
      if (block) {
        // `$$` bloğu (imleç içindeyken ham görünür): LaTeX, Markdown gibi süslenmez.
        wikilinks.push([line.from, line.to]);
        out.push(mathLine.range(line.from));
        pos = line.to + 1;
        continue;
      }
      // Önce satır ortasındaki `$$...$$`, sonra `$...$`.
      for (const [re, display] of [[/\$\$(?!\$)(.+?)\$\$/g, true], [INLINE_MATH_RE, false]] as const) {
        for (const m of line.text.matchAll(re)) {
          const start = line.from + m.index;
          const end = start + m[0].length;
          if (!m[1].trim() || inCode(start) || overlaps(start, end)) continue;
          wikilinks.push([start, end]);
          if (!reveal.has(line.number)) {
            out.push(Decoration.replace({ widget: new MathInline(m[1], display) }).range(start, end));
          }
        }
      }
      for (const m of line.text.matchAll(WIKILINK)) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (inCode(start) || overlaps(start, end)) continue;
        wikilinks.push([start, end]);
        if (reveal.has(line.number)) continue;
        const embed = m[0][0] === '!';
        const { target, alias } = splitLink(m[1]);
        const url = embed ? host.imageUrl(target) : null;
        if (url) {
          out.push(Decoration.replace({ widget: new Image(url, alias || target) }).range(start, end));
          continue;
        }
        const raw = m[1].split('|')[0].trim();
        const media = embed ? host.mediaEmbed(raw, alias) : null;
        if (media) {
          out.push(Decoration.replace({ widget: new Media(media) }).range(start, end));
          continue;
        }
        if (embed && host.canEmbed(target)) {
          out.push(Decoration.replace({ widget: new Embed(raw, host.embedVersion(), host) }).range(start, end));
          continue;
        }
        const inner = start + (embed ? 3 : 2);
        const pipe = m[1].indexOf('|');
        const textFrom = alias && pipe >= 0 ? inner + pipe + 1 : inner;
        hideRange(start, textFrom);
        hideRange(end - 2, end);
        if (textFrom < end - 2) {
          out.push(
            Decoration.mark({ class: 'cm-live-link', attributes: { 'data-wiki': raw } }).range(textFrom, end - 2),
          );
        }
      }
      // Vurgu (`==metin==`): işaretler imleç satırda değilken gizlenir. Aralık `wikilinks`e eklenmez ki
      // içindeki kalın/italik işaretleri ve bağlantılar her zamanki gibi işlensin.
      for (const m of line.text.matchAll(HIGHLIGHT_RE)) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (inCode(start) || inCode(end - 1) || overlaps(start, start + 2) || overlaps(end - 2, end)) continue;
        out.push(highlightMark.range(start + 2, end - 2));
        if (reveal.has(line.number)) continue;
        hideRange(start, start + 2);
        hideRange(end - 2, end);
      }
      // Dipnot: tanım (`[^1]: metin`) olduğu gibi kalır, yalnız etiketi renklenir; gönderme (`[^1]`)
      // imleç satırda değilken küçük bir üst simge olarak gösterilir.
      const def = FOOTNOTE_DEF_RE.exec(line.text);
      if (def && !inCode(line.from) && !inComment(line.from)) {
        wikilinks.push([line.from, line.from + def[0].length]);
        out.push(footnoteDef.range(line.from + def.index, line.from + def[0].length));
      }
      for (const m of line.text.matchAll(FOOTNOTE_REF_RE)) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (inCode(start) || overlaps(start, end)) continue;
        wikilinks.push([start, end]);
        if (reveal.has(line.number)) continue;
        hideRange(start, start + 2);
        hideRange(end - 1, end);
        out.push(footnoteRef.range(start + 2, end - 1));
      }
      // Görev alanları (📅 ⏫ 🔁…) imleç satırda değilken rozet olarak gösterilir.
      const task = reveal.has(line.number) || inCode(line.from + /^[\s>]*/.exec(line.text)![0].length) || inComment(line.from) ? null : parseTaskLine(line.text);
      if (task) {
        const start = line.from + task.prefix.length + 2;
        for (const f of task.fields) {
          out.push(Decoration.replace({ widget: new TaskChip(taskChip(f, { done: task.done })) }).range(start + f.from, start + f.to));
        }
      }
      // Blok kimliği (`metin ^kimlik`) imleç satırda değilken gizlenir.
      const blockId = reveal.has(line.number) ? null : BLOCK_ID_RE.exec(line.text);
      if (blockId && !inCode(line.to - 1)) hideRange(line.from + blockId.index, line.to);
      pos = line.to + 1;
    }

    tree.iterate({
      from,
      to,
      enter: (node) => {
        switch (node.name) {
          case 'Frontmatter': {
            for (let pos = node.from; pos < node.to; ) {
              const line = doc.lineAt(pos);
              out.push(frontmatterLine.range(line.from));
              pos = line.to + 1;
            }
            return false;
          }
          case 'FencedCode':
          case 'CodeBlock': {
            const last = Math.min(node.to, to);
            for (let pos = Math.max(node.from, from); pos <= last; ) {
              const line = doc.lineAt(pos);
              out.push(codeLine.range(line.from));
              pos = line.to + 1;
            }
            return false;
          }
          case 'Blockquote': {
            // Bilgi kutusu: `> [!tür] Başlık`
            const first = doc.lineAt(node.from);
            const mark = /^\s*>\s?/.exec(first.text);
            const m = mark && node.from === first.from ? CALLOUT_RE.exec(first.text.slice(mark[0].length)) : null;
            if (!mark || !m) break;
            const kind = calloutKind(m[1]);
            const lastLine = doc.lineAt(node.to).number;
            // Katlanabilir kutu: kapalıyken gövde satırları liveTables alanında gizlenir.
            const fold = calloutFold(state, node.from, node.to);
            for (let n = first.number; n <= (fold?.hidden ? first.number : lastLine); n++) {
              const cls = `cm-callout cm-callout-${kind.color}${n === first.number ? ' cm-callout-head' : ''}${n === lastLine || fold?.hidden ? ' cm-callout-end' : ''}${fold?.hidden ? ' cm-callout-collapsed' : ''}`;
              out.push(Decoration.line({ class: cls }).range(doc.line(n).from));
            }
            if (fold && !foldMarked.has(first.from)) {
              foldMarked.add(first.from);
              out.push(Decoration.widget({ widget: new CalloutFold(fold.collapsed), side: 1 }).range(first.to));
            }
            if (!reveal.has(first.number)) {
              const start = first.from + mark[0].length;
              const end = first.to - m[3].length;
              if (m[3].trim()) hideRange(start, end);
              else out.push(Decoration.replace({ widget: new CalloutTitle(kind.title) }).range(start, first.to));
            }
            break;
          }
          case 'HeaderMark': {
            const parent = node.node.parent;
            if (parent?.name.startsWith('ATXHeading') && node.from === parent.from && !shown(node.from)) {
              hideRange(node.from, withSpace(node.to));
            }
            break;
          }
          case 'EmphasisMark':
          case 'StrikethroughMark':
            if (!shown(node.from) && !overlaps(node.from, node.to)) hideRange(node.from, node.to);
            break;
          case 'InlineCode':
            if (node.from < node.to) out.push(inlineCode.range(node.from, node.to));
            break;
          case 'CodeMark':
            if (node.node.parent?.name === 'InlineCode' && !shown(node.from)) hideRange(node.from, node.to);
            break;
          case 'QuoteMark':
            out.push(quoteLine.range(doc.lineAt(node.from).from));
            if (!shown(node.from)) hideRange(node.from, withSpace(node.to));
            break;
          case 'ListMark': {
            const item = node.node.parent;
            if (shown(node.from) || item?.parent?.name !== 'BulletList') break;
            if (item.getChild('Task')) hideRange(node.from, withSpace(node.to));
            else out.push(Decoration.replace({ widget: new Bullet() }).range(node.from, node.to));
            break;
          }
          case 'TaskMarker': {
            if (shown(node.from)) break;
            const checked = /x/i.test(doc.sliceString(node.from, node.to));
            out.push(Decoration.replace({ widget: new Checkbox(checked) }).range(node.from, node.to));
            const task = node.node.parent;
            const textFrom = withSpace(node.to);
            if (checked && task && textFrom < task.to) out.push(taskDone.range(textFrom, task.to));
            break;
          }
          case 'Link': {
            if (overlaps(node.from, node.to)) return false;
            const url = node.node.getChild('URL');
            const marks = node.node.getChildren('LinkMark');
            if (!url || marks.length < 2 || shown(node.from)) break;
            hideRange(node.from, marks[0].to);
            hideRange(marks[1].from, node.to);
            if (marks[0].to < marks[1].from) {
              const href = doc.sliceString(url.from, url.to);
              out.push(
                Decoration.mark({ class: 'cm-live-link', attributes: { 'data-href': href } }).range(
                  marks[0].to,
                  marks[1].from,
                ),
              );
            }
            break;
          }
          case 'Image': {
            if (overlaps(node.from, node.to)) return false;
            const url = node.node.getChild('URL');
            if (!url || shown(node.from) || doc.lineAt(node.from).number !== doc.lineAt(node.to).number) return false;
            const src = host.imageUrl(doc.sliceString(url.from, url.to));
            if (src) {
              const marks = node.node.getChildren('LinkMark');
              const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
              out.push(Decoration.replace({ widget: new Image(src, alt) }).range(node.from, node.to));
            } else {
              const marks = node.node.getChildren('LinkMark');
              const size = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
              const media = host.mediaEmbed(doc.sliceString(url.from, url.to), size);
              if (media) out.push(Decoration.replace({ widget: new Media(media) }).range(node.from, node.to));
            }
            return false;
          }
          case 'HorizontalRule':
            if (!shown(node.from)) out.push(Decoration.replace({ widget: new Rule() }).range(node.from, node.to));
            break;
        }
        return undefined;
      },
    });
  }
  return Decoration.set(out, true);
}

// ---------- Tablolar ----------
// Tablo birden çok satırı kapladığı için blok süslemesi gerekir; bunlar yalnızca bir
// StateField'dan verilebilir. Odak bilgisi de (view'a erişim olmadığından) alanda tutulur.

const setFocus = StateEffect.define<boolean>();
const focusField = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFocus) ? e.value : v), value),
});

// ---------- Katlanabilir bilgi kutuları ----------
// Katlama yalnız görünümdedir, belge değişmez: `-` kapalı, `+` açık başlar; okla değiştirilen kutuların
// ilk satır konumları burada tutulur.

const toggleCallout = StateEffect.define<number>();
const calloutToggles = StateField.define<readonly number[]>({
  create: () => [],
  update(value, tr) {
    if (tr.docChanged && value.length) value = [...new Set(value.map((pos) => tr.changes.mapPos(pos)))];
    for (const e of tr.effects) {
      if (e.is(toggleCallout)) value = value.includes(e.value) ? value.filter((p) => p !== e.value) : [...value, e.value];
    }
    return value;
  },
});

/**
 * Alıntı düğümü katlanabilir bir bilgi kutusuysa durumu: collapsed = kapalı; hidden = gövde gerçekten
 * gizli (imleç gövdeye girince düzenlenebilsin diye geçici olarak gösterilir).
 */
function calloutFold(state: EditorState, from: number, to: number) {
  const doc = state.doc;
  const first = doc.lineAt(from);
  const mark = /^\s*>\s?/.exec(first.text);
  const m = mark && from === first.from ? CALLOUT_RE.exec(first.text.slice(mark[0].length)) : null;
  if (!m || !m[2]) return null;
  const toggled = state.field(calloutToggles, false)?.includes(first.from) ?? false;
  const collapsed = (m[2] === '-') !== toggled;
  const last = doc.lineAt(to);
  if (last.number === first.number) return { collapsed, hidden: false, bodyFrom: first.to, bodyTo: first.to };
  const bodyFrom = first.to + 1;
  const inBody = !!state.field(focusField, false) && state.selection.ranges.some((r) => r.from <= last.to && r.to >= bodyFrom);
  return { collapsed, hidden: collapsed && !inBody, bodyFrom, bodyTo: last.to };
}

/** Blok bileşenine tıklanınca imleci kaynağına taşır; blok ham haline döner. */
function editOnClick(view: EditorView, wrap: HTMLElement) {
  wrap.addEventListener('mousedown', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('a, .tag') || e.button !== 0) return;
    e.preventDefault();
    showSource(view, wrap, 0);
  });
}

/** İmleci blok bileşeninin kaynağındaki `row`. satıra taşır (tablodaki "kaynak" düğmesi de bunu kullanır). */
function showSource(view: EditorView, wrap: HTMLElement, row: number) {
  const start = view.state.doc.lineAt(view.posAtDOM(wrap));
  const line = view.state.doc.line(Math.min(start.number + row, view.state.doc.lines));
  view.focus();
  view.dispatch({ selection: { anchor: line.to }, effects: setFocus.of(true) });
}

class MathBlock extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }
  eq(other: MathBlock) {
    return other.tex === this.tex;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'cm-live-block cm-live-mathblock';
    el.innerHTML = mathHtml(this.tex, true);
    editOnClick(view, el);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Mermaid diyagramı ya da (draw verilmişse) bir eklentinin çizdiği kod bloğu. */
class Diagram extends WidgetType {
  constructor(
    readonly source: string,
    readonly version: number,
    readonly draw: ((el: HTMLElement, source: string) => unknown) | null = null,
  ) {
    super();
  }
  eq(other: Diagram) {
    return other.source === this.source && other.version === this.version;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'cm-live-block';
    const inner = el.appendChild(document.createElement('div'));
    inner.className = this.draw ? 'plugin-block' : 'diagram';
    void Promise.resolve(this.draw ? this.draw(inner, this.source) : renderDiagram(inner, this.source)).then(() => view.requestMeasure());
    editOnClick(view, el);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** `$$ ... $$` blokları: tek satırda ya da `$$` satırları arasında. Kod blokları içindekiler sayılmaz. */
const mathCache = new WeakMap<Text, { from: number; to: number; tex: string }[]>();
function mathBlocks(state: EditorState) {
  const doc = state.doc;
  let out = mathCache.get(doc);
  if (out) return out;
  out = [];
  const tree = syntaxTree(state);
  const skip = (pos: number) => {
    for (let n: { name: string; parent: any } | null = tree.resolveInner(pos, 1); n; n = n.parent) {
      if (n.name.includes('Code') || n.name === 'Frontmatter') return true;
    }
    return false;
  };
  for (let n = 1; n <= doc.lines; n++) {
    const first = doc.line(n);
    const text = first.text.trim();
    if (!text.startsWith('$$') || skip(first.from)) continue;
    if (text.length > 4 && text.endsWith('$$')) {
      out.push({ from: first.from, to: first.to, tex: text.slice(2, -2) });
      continue;
    }
    for (let m = n + 1; m <= Math.min(doc.lines, n + 200); m++) {
      const last = doc.line(m);
      if (!last.text.trim().endsWith('$$')) continue;
      const tex = doc.sliceString(first.from, last.to).trim().slice(2, -2);
      if (tex.trim()) out.push({ from: first.from, to: last.to, tex });
      n = m;
      break;
    }
  }
  mathCache.set(doc, out);
  return out;
}

function buildTables(state: EditorState, host: LiveHost): DecorationSet {
  const out: Range<Decoration>[] = [];
  const doc = state.doc;
  const focused = state.field(focusField);
  const editing = (from: number, to: number) => focused && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const blocks = mathBlocks(state);
  for (const b of blocks) {
    if (!editing(b.from, b.to)) out.push(Decoration.replace({ widget: new MathBlock(b.tex), block: true }).range(b.from, b.to));
  }
  const inMath = (from: number, to: number) => blocks.some((b) => from <= b.to && to >= b.from);
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode') {
        const info = node.node.getChild('CodeInfo');
        const from = doc.lineAt(node.from).from;
        const last = doc.lineAt(node.to);
        const closed = last.number > doc.lineAt(from).number && /^\s*(```|~~~)/.test(last.text);
        const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : '';
        const draw = lang && lang !== 'mermaid' ? host.codeBlock(lang) : null;
        if (closed && (lang === 'mermaid' || draw) && !editing(from, last.to)) {
          const source = doc.sliceString(Math.min(doc.lineAt(from).to + 1, last.from), Math.max(last.from - 1, doc.lineAt(from).to + 1));
          if (source.trim() || isTaskLang(lang)) {
            out.push(Decoration.replace({ widget: new Diagram(source, host.embedVersion(), draw), block: true }).range(from, last.to));
          }
        }
        return false;
      }
      if (node.name === 'Blockquote') {
        // Kapalı bilgi kutusunun gövdesi (ilk satırdan sonrası) gizlenir.
        const fold = inMath(node.from, node.to) ? null : calloutFold(state, node.from, node.to);
        if (fold?.hidden) out.push(Decoration.replace({ block: true }).range(fold.bodyFrom, fold.bodyTo));
        return false;
      }
      if (node.name === 'Table') {
        if (inMath(node.from, node.to)) return false;
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        if (!editing(from, to)) {
          const widget = new TableWidget(doc.sliceString(from, to), host.embedVersion(), host, showSource);
          out.push(Decoration.replace({ widget, block: true }).range(from, to));
        }
        return false;
      }
      // Tablolar yalnızca en üst düzeyde aranır (alıntı/liste içindekiler ham kalır).
      return node.name === 'Document';
    },
  });
  return Decoration.set(out, true);
}

function liveTables(host: LiveHost): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => buildTables(state, host),
    update(value, tr) {
      const changed =
        tr.docChanged ||
        !!tr.selection ||
        syntaxTree(tr.startState) !== syntaxTree(tr.state) ||
        tr.effects.some((e) => e.is(setFocus) || e.is(refreshLinks) || e.is(toggleCallout));
      return changed ? buildTables(tr.state, host) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const track = (focused: boolean) => (_e: Event, view: EditorView) => {
    queueMicrotask(() => {
      if (view.state.field(focusField, false) !== focused) view.dispatch({ effects: setFocus.of(focused) });
    });
    return false;
  };
  return [focusField, calloutToggles, field, EditorView.domEventHandlers({ focus: track(true), blur: track(false) })];
}

export function livePreview(host: LiveHost): Extension {
  return [liveTables(host), livePlugin(host), propsPanel(host)];
}

function livePlugin(host: LiveHost) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view, host);
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          u.focusChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state) ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinks) || e.is(toggleCallout) || e.is(setFocus)))
        ) {
          this.decorations = build(u.view, host);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        mousedown(e) {
          const el = (e.target as HTMLElement).closest<HTMLElement>('.cm-live-link');
          if (!el || e.button > 1) return false;
          const newTab = e.ctrlKey || e.metaKey || e.button === 1;
          e.preventDefault();
          if (el.dataset.wiki) host.openLink(el.dataset.wiki, newTab, e.altKey);
          else if (el.dataset.href) host.openUrl(el.dataset.href, newTab);
          return true;
        },
      },
    },
  );
}
