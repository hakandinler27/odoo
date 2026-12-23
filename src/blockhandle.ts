// Blok tutamacı: bloğun üstüne gelince sol kenar boşluğunda beliren düğme. Sürüklemek bloğu (başlığı bölümüyle,
// liste öğesini alt öğeleriyle) taşır, tıklamak blok menüsünü açar. Katlama oklarının solunda durur.
import type { Extension } from '@codemirror/state';
import { type BlockInfo, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { blockAt, blockLabel, dropTarget, indentOf, kindOf, turnKinds } from '../shared/blocks.js';
import { type Block, blocksOf, convert, duplicate, lineAt, lineStart, moveBlock, moveBlockTo, remove, type Target, type TurnKind } from './blocks';
import { icon } from './icons';
import { L } from './i18n';
import { blockIcon } from './slash';
import { h } from './ui';
import { zoomTo } from './zoom';
import { zoomField } from './zoom-state';

export interface BlockHost {
  /** Satırdaki (0 tabanlı) bloğun bağlantısını panoya kopyalar. */
  copyBlockLink(line: number): void;
}

const KIND_LABELS: Record<TurnKind, string> = {
  paragraph: L('Metin'),
  h1: L('Başlık 1'),
  h2: L('Başlık 2'),
  h3: L('Başlık 3'),
  h4: L('Başlık 4'),
  bullet: L('Madde listesi'),
  ordered: L('Numaralı liste'),
  task: L('Görev'),
  quote: L('Alıntı'),
  callout: L('Bilgi kutusu'),
  code: L('Kod bloğu'),
};

type Item = { label: string; run: () => void; icon?: HTMLElement; danger?: boolean; checked?: boolean; keep?: boolean } | null;

let closeMenu: (() => void) | null = null;

/** Klavyeyle de gezilebilen blok menüsü (↑↓, Enter, Esc). */
function openMenu(view: EditorView, block: Block, at: { x: number; y: number }, host: BlockHost) {
  closeMenu?.();
  const menu = h('div', { className: 'ctx-menu block-menu', tabIndex: -1 });
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', L('Blok menüsü'));
  const doc = view.state.doc;
  const close = (focus = true) => {
    menu.remove();
    window.removeEventListener('mousedown', outside, true);
    window.removeEventListener('blur', blur);
    closeMenu = null;
    if (focus && view.dom.isConnected) view.focus();
  };
  const outside = (e: Event) => void (!menu.contains(e.target as Node) && close(false));
  const blur = () => close(false);
  const show = (items: Item[], focus = 0) => {
    menu.replaceChildren(
      ...items.map((it) => {
        if (!it) return h('hr');
        const el = h('div', { className: it.danger ? 'danger' : '', tabIndex: -1 }, it.icon ?? null, h('span', {}, it.label), it.checked ? h('span', { className: 'check' }, '✓') : null);
        el.setAttribute('role', 'menuitem');
        el.onclick = () => {
          if (it.keep) return it.run();
          close();
          // Menü açıkken not değiştiyse (eşitleme) blok artık başka yerde olabilir.
          if (view.state.doc === doc) it.run();
        };
        el.onmousemove = () => el.focus();
        return el;
      }),
    );
    const rows = menu.querySelectorAll<HTMLElement>('[role=menuitem]');
    rows[Math.min(focus, rows.length - 1)]?.focus();
    const { innerWidth: w, innerHeight: ht } = window;
    menu.style.left = Math.max(4, Math.min(at.x, w - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(at.y, ht - menu.offsetHeight - 4)) + 'px';
  };
  const kinds = turnKinds(block);
  const now = kindOf(block);
  const section = block.type === 'heading';
  const withIcon = (name: string) => {
    const el = h('span', { className: 'block-icon' });
    el.append(icon(name, 15));
    return el;
  };
  const main = (): Item[] => [
    ...(kinds.length ? [{ label: L('Dönüştür…'), icon: withIcon('swap'), keep: true, run: () => show(turn()) }] : []),
    { label: section ? L('Bölümü çoğalt') : L('Çoğalt'), icon: withIcon('file-plus'), run: () => void duplicate(view, block) },
    { label: L('Yukarı taşı'), icon: withIcon('arrow-up'), run: () => void moveBlock(view, block, -1) },
    { label: L('Aşağı taşı'), icon: withIcon('arrow-down'), run: () => void moveBlock(view, block, 1) },
    ...(block.type === 'hr' ? [] : [{ label: section ? L('Başlık bağlantısını kopyala') : L('Blok bağlantısını kopyala'), icon: blockIcon('link'), run: () => host.copyBlockLink(block.from) }]),
    ...(section || block.type === 'item' ? [{ label: L('Yakınlaş'), icon: withIcon('search'), run: () => zoomTo(view, block) }] : []),
    null,
    { label: section ? L('Bölümü sil') : L('Sil'), icon: withIcon('x'), danger: true, run: () => void remove(view, block) },
  ];
  const turn = (): Item[] => [
    { label: L('Geri'), icon: withIcon('arrow-left'), keep: true, run: () => show(main()) },
    null,
    ...kinds.map((k) => ({ label: KIND_LABELS[k], icon: blockIcon(k), checked: k === now, run: () => void convert(view, block, k) })),
  ];
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  menu.addEventListener('keydown', (e) => {
    const rows = [...menu.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => rows[(n + rows.length) % rows.length].focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') rows[i]?.click();
    else if (e.key === 'ArrowLeft') show(main());
    else if (e.key === 'Escape' || e.key === 'Tab') close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.body.append(menu);
  show(main());
  window.addEventListener('mousedown', outside, true);
  window.addEventListener('blur', blur);
  closeMenu = close;
}

/** İmlecin olduğu bloğun menüsünü açar (klavyeyle erişim için). Blok yoksa false. */
export function blockMenuAtCursor(view: EditorView, host: BlockHost): boolean {
  const { head } = view.state.selection.main;
  const block = blockAt(blocksOf(view.state), lineAt(view.state, head));
  if (!block || block.type === 'frontmatter') return false;
  const rect = view.coordsAtPos(head) ?? view.dom.getBoundingClientRect();
  openMenu(view, block, { x: rect.left, y: rect.bottom + 4 }, host);
  return true;
}

class Handle {
  readonly el: HTMLElement;
  readonly line: HTMLElement;
  block: Block | null = null;
  /** Süren sürüklemeyi iptal eder. */
  cancel: (() => void) | null = null;

  constructor(
    readonly view: EditorView,
    readonly host: BlockHost,
  ) {
    this.el = h('div', { className: 'cm-block-handle', title: L('Taşımak için sürükle, menü için tıkla'), hidden: true });
    this.el.setAttribute('aria-hidden', 'true');
    this.el.append(icon('grip', 14));
    this.line = h('div', { className: 'cm-block-drop', hidden: true });
    view.scrollDOM.append(this.el, this.line);
    this.el.addEventListener('mousedown', this.press);
    view.scrollDOM.addEventListener('pointermove', this.hover);
    view.scrollDOM.addEventListener('pointerleave', this.hide);
  }

  update(u: ViewUpdate) {
    if (!u.docChanged && !u.transactions.some((tr) => tr.effects.length)) return;
    this.hide();
    if (u.docChanged) this.cancel?.();
  }
  destroy() {
    this.cancel?.();
    this.view.scrollDOM.removeEventListener('pointermove', this.hover);
    this.view.scrollDOM.removeEventListener('pointerleave', this.hide);
    this.el.remove();
    this.line.remove();
  }

  hide = () => {
    if (this.cancel) return;
    this.block = null;
    this.el.hidden = true;
  };

  /** Ekran yüksekliğindeki satır bloğu; içerik dışında (ya da yakınlaşmada gizli bölümde) null. */
  infoAt(y: number): BlockInfo | null {
    const { view } = this;
    const top = y - view.documentTop;
    if (top < 0 || top > view.contentHeight) return null;
    const info = view.lineBlockAtHeight(top);
    const zoom = view.state.field(zoomField, false);
    return zoom && (info.from < zoom.from || info.from > zoom.to) ? null : info;
  }

  hover = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.buttons || this.cancel || this.el.contains(e.target as Node)) return;
    const { view } = this;
    const info = this.infoAt(e.clientY);
    const doc = blocksOf(view.state);
    const block = info && blockAt(doc, lineAt(view.state, info.from));
    if (!block || block.type === 'frontmatter' || view.state.readOnly) return this.hide();
    if (block === this.block && !this.el.hidden) return;
    this.block = block;
    // İlk satırın hizasında; blok yukarı doğru görünümden taşmışsa görünen ilk yerde.
    const pos = lineStart(view.state, block.from);
    const row = view.coordsAtPos(pos, 1);
    const box = view.lineBlockAt(pos);
    const scroller = view.scrollDOM.getBoundingClientRect();
    const boxTop = box.top + view.documentTop;
    const isWidget = !row || row.bottom - row.top > 60 || row.top < boxTop - 2 || row.top > boxTop + box.height;
    const middle = isWidget ? boxTop + 18 : (row.top + row.bottom) / 2;
    const y = Math.max(middle, scroller.top + 14);
    this.el.hidden = false;
    this.el.style.top = y - scroller.top + view.scrollDOM.scrollTop - 11 + 'px';
    this.el.style.left = view.contentDOM.getBoundingClientRect().left - scroller.left + view.scrollDOM.scrollLeft + 'px';
  };

  press = (e: MouseEvent) => {
    e.preventDefault(); // Seçim ve odak yerinde kalsın.
    e.stopPropagation();
    const block = this.block;
    if (e.button !== 0 || !block) return;
    const { view } = this;
    const start = { x: e.clientX, y: e.clientY };
    let ghost: HTMLElement | null = null;
    let target: Target | null = null;
    let y = e.clientY;
    let timer = 0;
    const update = () => {
      target = this.findTarget(block, y);
      this.drawLine(target);
    };
    const move = (ev: MouseEvent) => {
      y = ev.clientY;
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        const label = blockLabel(blocksOf(view.state), block);
        ghost = document.body.appendChild(h('div', { className: 'block-ghost' }, label.slice(0, 60) || L('Blok')));
        document.documentElement.classList.add('block-dragging');
        this.el.classList.add('dragging');
        // Kenara yaklaşınca sayfa kayar.
        timer = window.setInterval(() => {
          const r = view.scrollDOM.getBoundingClientRect();
          const by = y < r.top + 36 ? -12 : y > r.bottom - 36 ? 12 : 0;
          if (by) (view.scrollDOM.scrollTop += by), update();
        }, 30);
      }
      ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
      update();
    };
    const finish = (apply: boolean) => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', stop);
      clearInterval(timer);
      ghost?.remove();
      document.documentElement.classList.remove('block-dragging');
      this.el.classList.remove('dragging');
      this.line.hidden = true;
      this.cancel = null;
      if (!apply) return void this.hide();
      if (ghost) {
        this.hide();
        if (target) moveBlockTo(view, block, target);
      } else {
        const r = this.el.getBoundingClientRect();
        openMenu(view, block, { x: r.left, y: r.bottom + 2 }, this.host);
      }
    };
    const up = () => finish(true);
    const stop = () => finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    this.cancel = stop;
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', stop);
  };

  /** İşaretçinin yüksekliğine göre bırakılacak yer. */
  findTarget(block: Block, y: number): Target | null {
    const { view } = this;
    const { state } = view;
    const zoom = state.field(zoomField, false);
    const max = view.documentTop + view.contentHeight - 1;
    const info = this.infoAt(Math.max(view.documentTop + 1, Math.min(y, max))) ?? (zoom ? view.lineBlockAt(y < view.documentTop + 40 ? zoom.from : zoom.to) : null);
    if (!info) return null;
    const doc = blocksOf(state);
    const lower = y > view.documentTop + (info.top + info.bottom) / 2;
    const first = lineAt(state, info.from);
    const last = lineAt(state, info.to);
    const over = blockAt(doc, first);
    // Katlanmış öğe ve bileşen olarak çizilen blok (tablo, diyagram) tek satır gibi görünür: alt yarısı bütününün ardıdır.
    if (last > first && over?.type === 'item' && block.type === 'item' && lower) {
      return over.from >= block.from && over.from <= block.end ? null : { at: over.end + 1, indent: over.indent };
    }
    return dropTarget(doc, block, lower ? last : first, lower);
  }

  /** Bırakma çizgisi: hedef satırın üstünde, öğenin geleceği girintide. */
  drawLine(target: Target | null) {
    const { view, line } = this;
    line.hidden = !target;
    if (!target) return;
    const { state } = view;
    const { lines } = blocksOf(state);
    let next = target.at;
    while (next < lines.length && !lines[next].trim()) next++;
    let prev = target.at - 1;
    while (prev > 0 && !lines[prev].trim()) prev--;
    const above = prev >= 0 ? view.lineBlockAt(lineStart(state, prev)).bottom : null;
    const below = next < lines.length ? view.lineBlockAt(lineStart(state, next)).top : null;
    const y = above == null ? below! : below == null ? above : (above + below) / 2;
    const scroller = view.scrollDOM.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    // Girinti: aynı girintideki görünen bir öğenin metninden ölçülür, yoksa yaklaşık hesaplanır.
    let left = content.left + 40;
    if (target.indent) {
      left += indentOf(target.indent).col * view.defaultCharacterWidth * 0.55;
      for (const n of [next, prev, target.at - 1]) {
        const text = lines[n];
        if (text === undefined || indentOf(text).len !== target.indent.length) continue;
        const c = view.coordsAtPos(lineStart(state, n) + target.indent.length);
        if (c) left = c.left;
        break;
      }
    }
    line.style.top = y + view.documentTop - scroller.top + view.scrollDOM.scrollTop - 1.5 + 'px';
    line.style.left = left - scroller.left + view.scrollDOM.scrollLeft + 'px';
    line.style.width = Math.max(40, content.right - 40 - left) + 'px';
  }
}

export const blockHandle = (host: BlockHost): Extension =>
  ViewPlugin.define((view) => new Handle(view, host));
