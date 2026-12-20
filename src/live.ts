// Canlı önizleme: imlecin bulunmadığı satırlarda Markdown işaretlerini gizler,
// bağlantıları, görev kutularını ve görselleri editörün içinde işlenmiş gösterir.
import { syntaxTree } from '@codemirror/language';
import { type Range, StateEffect } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { splitLink } from '../shared/links.js';

export interface LiveHost {
  /** Gösterilebilir bir görselse adresini, değilse null döndürür. */
  imageUrl(target: string): string | null;
  openLink(target: string, newTab: boolean): void;
  openUrl(href: string, newTab: boolean): void;
  /** Not gömme (`![[Not]]`): hedef gömülebilir bir notsa içeriğini verilen öğeye doldurur. */
  canEmbed(target: string): boolean;
  fillEmbed(el: HTMLElement, raw: string): Promise<void>;
  /** Kasa her değiştiğinde artar; gömülü içeriğin yenilenmesini sağlar. */
  embedVersion(): number;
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
      const marker = view.state.sliceDoc(pos, pos + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({
        changes: { from: pos + 1, to: pos + 2, insert: marker[1] === ' ' ? 'x' : ' ' },
        userEvent: 'input',
      });
    });
    return box;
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
    edit.title = 'Gömme satırını düzenle';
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

  const wikilinks: [number, number][] = [];
  const overlaps = (from: number, to: number) => wikilinks.some(([a, b]) => from < b && to > a);

  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      for (const m of line.text.matchAll(WIKILINK)) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (inCode(start)) continue;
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

export function livePreview(host: LiveHost) {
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
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinks)))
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
          if (el.dataset.wiki) host.openLink(el.dataset.wiki, newTab);
          else if (el.dataset.href) host.openUrl(el.dataset.href, newTab);
          return true;
        },
      },
    },
  );
}
