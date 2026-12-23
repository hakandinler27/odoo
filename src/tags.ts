// Sol paneldeki etiket bölmesi ile sağ paneldeki "Bağlantısız anmalar" bölümü.
import { L } from './i18n';
import { fold, noteName } from '../shared/links.js';
import { icon } from './icons';
import './styles/tags-mentions.css';
import type { MentionHit, Snapshot } from './types';
import { h } from './ui';

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
const persist = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

// ---------- Etiket bölmesi ----------

interface TagNode {
  /** Bu düzeydeki ad: "proje/defter" için "defter" */
  name: string;
  /** Tam etiket: "proje/defter" */
  full: string;
  /** Etiketi (ya da bir alt etiketini) taşıyan notlar; aynı not bir kez sayılır. */
  notes: Set<string>;
  children: Map<string, TagNode>;
}

/** Etiketleri "/" ile iç içe bir ağaca dizer. Üst etiketin sayısı alt etiketlerini de kapsar. */
export function buildTagTree(notes: Snapshot['notes']): TagNode[] {
  const root = new Map<string, TagNode>();
  for (const n of notes) {
    for (const tag of n.tags) {
      let level = root;
      let full = '';
      for (const part of tag.split('/').filter(Boolean)) {
        full = full ? `${full}/${part}` : part;
        // "Proje" ile "proje" aynı etikettir; ilk görülen yazım gösterilir.
        let node = level.get(fold(part));
        if (!node) level.set(fold(part), (node = { name: part, full, notes: new Set(), children: new Map() }));
        node.notes.add(n.path);
        full = node.full;
        level = node.children;
      }
    }
  }
  return sorted(root);
}

const sorted = (level: Map<string, TagNode>) => [...level.values()].sort((a, b) => collator.compare(a.name, b.name));

function flatten(nodes: TagNode[], out: TagNode[] = []): TagNode[] {
  for (const n of nodes) {
    out.push(n);
    flatten(sorted(n.children), out);
  }
  return out;
}

/**
 * Etiket bölmesini kurar. Dönen `render`, kasa her yenilendiğinde çağrılır.
 * @param pane #tags-pane
 * @param onPick etikete tıklanınca (başında # olmadan tam etiket)
 */
export function createTagPane(pane: HTMLElement, onPick: (tag: string) => void) {
  const open = new Set<string>(load<string[]>('tagsExpanded', []));
  let tree: TagNode[] = [];
  const filter = h('input', { className: 'tag-filter', type: 'search', placeholder: L('Etiket süz…'), spellcheck: false });
  const list = h('div', { id: 'tag-tree' });
  const total = h('div', { className: 'tag-total' });
  pane.replaceChildren(filter, list, total);

  const toggle = (node: TagNode) => {
    const key = fold(node.full);
    if (!open.delete(key)) open.add(key);
    persist('tagsExpanded', [...open]);
    draw(key);
  };

  function row(node: TagNode, flat: boolean): HTMLElement {
    const parent = node.children.size > 0 && !flat;
    const isOpen = parent && open.has(fold(node.full));
    const caret = parent
      ? h('span', {
          className: 'caret',
          title: isOpen ? L('Daralt') : L('Genişlet'),
          onclick: (e: MouseEvent) => {
            e.stopPropagation();
            toggle(node);
          },
        })
      : null;
    caret?.append(icon('chevron', 14));
    const prefix = flat && node.full.length > node.name.length ? node.full.slice(0, -node.name.length) : '';
    return h(
      'div',
      {
        className: 'tree-row tag-row ' + (parent ? 'dir' + (isOpen ? ' open' : '') : 'file'),
        title: L`#${node.full} — ${node.notes.size} not\nTıkla: bu etiketi taşıyan notları ara`,
        tabIndex: 0,
        dataset: { tag: fold(node.full) },
        onclick: () => onPick(node.full),
        onkeydown: (e: KeyboardEvent) => onKey(e, node, parent, isOpen),
      },
      caret,
      h('span', { className: 'hash' }, '#'),
      h('span', { className: 'label' }, prefix && h('span', { className: 'parent' }, prefix), node.name),
      h('span', { className: 'count' }, String(node.notes.size)),
    );
  }

  function onKey(e: KeyboardEvent, node: TagNode, parent: boolean, isOpen: boolean) {
    const rows = [...list.querySelectorAll<HTMLElement>('.tag-row')];
    const at = rows.indexOf(e.currentTarget as HTMLElement);
    if (e.key === 'Enter' || e.key === ' ') onPick(node.full);
    else if (e.key === 'ArrowDown') rows[at + 1]?.focus();
    else if (e.key === 'ArrowUp') (rows[at - 1] ?? filter).focus();
    else if (e.key === 'ArrowRight' && parent && !isOpen) toggle(node);
    else if (e.key === 'ArrowLeft' && parent && isOpen) toggle(node);
    else return;
    e.preventDefault();
  }

  const build = (nodes: TagNode[]): HTMLElement[] =>
    nodes.flatMap((n) => {
      const el = row(n, false);
      return n.children.size && open.has(fold(n.full))
        ? [el, h('div', { className: 'tree-children' }, ...build(sorted(n.children)))]
        : [el];
    });

  /** @param focus yeniden çizimden sonra odaklanacak satırın etiketi (klavyeyle aç/kapa için) */
  function draw(focus?: string) {
    const all = flatten(tree);
    filter.hidden = all.length === 0;
    total.textContent = all.length ? L`${all.length} etiket` : '';
    if (!all.length) {
      return list.replaceChildren(
        h(
          'div',
          { className: 'tag-empty' },
          L('Bu kasada henüz etiket yok.'),
          h('br'),
          L('Bir notta '),
          h('code', {}, L('#etiket')),
          L(' yazınca burada görünür; '),
          h('code', {}, L('#proje/defter')),
          L(' gibi iç içe de olabilir.'),
        ),
      );
    }
    const q = fold(filter.value.trim().replace(/^#/, ''));
    if (q) {
      // Süzerken ağaç düzleşir: alt etiketler tam adlarıyla listelenir.
      const hits = all.filter((n) => fold(n.full).includes(q)).sort((a, b) => collator.compare(a.full, b.full));
      list.replaceChildren(
        ...(hits.length
          ? hits.map((n) => row(n, true))
          : [h('div', { className: 'tag-empty' }, L`“${filter.value.trim()}” ile eşleşen etiket yok.`)]),
      );
    } else {
      list.replaceChildren(...build(tree));
    }
    if (focus) list.querySelector<HTMLElement>(`[data-tag="${CSS.escape(focus)}"]`)?.focus();
  }

  filter.addEventListener('input', () => draw());
  filter.addEventListener('keydown', (e) => {
    const first = list.querySelector<HTMLElement>('.tag-row');
    if (e.key === 'ArrowDown') (e.preventDefault(), first?.focus());
    else if (e.key === 'Enter') first?.click();
    else if (e.key === 'Escape' && filter.value) (e.stopPropagation(), (filter.value = ''), draw());
  });

  return {
    render(notes: Snapshot['notes']) {
      tree = buildTagTree(notes);
      draw();
    },
    /** Sekme açıldığında süzme kutusuna odaklanır. */
    focus() {
      if (!filter.hidden) filter.focus();
    },
  };
}

// ---------- Bağlantısız anmalar ----------

export type Mentions = { path: string; lines: MentionHit[] }[];
/** VaultIndex.unlinkedMentions en çok bu kadar not döndürür; sınıra ulaşılınca sayı "50+" görünür. */
const MAX_NOTES = 50;

/**
 * Bölüm başlığını daralt/genişlet düğmesine çevirir; tercih hatırlanır.
 * Daraltılmışken anmalar hiç hesaplanmaz; `onOpen` genişletilince çağrılır.
 */
export function createMentionsSection(section: HTMLElement, head: HTMLElement, onOpen: () => void) {
  const caret = h('span', { className: 'caret' });
  caret.append(icon('chevron', 12));
  head.prepend(caret);
  let collapsed = load('mentionsCollapsed', false);
  const apply = () => section.classList.toggle('collapsed', collapsed);
  apply();
  head.addEventListener('click', () => {
    collapsed = !collapsed;
    persist('mentionsCollapsed', collapsed);
    apply();
    if (!collapsed) onOpen();
  });
  return { collapsed: () => collapsed };
}

/**
 * Anma listesini çizer.
 * @param items null: açık not yok ya da bölüm daraltılmış (liste ve sayı boşaltılır)
 * @param on.link "Bağla" düğmesi: tek bir anmayı bağlantıya çevirir
 */
export function renderMentions(
  list: HTMLElement,
  count: HTMLElement,
  items: Mentions | null,
  on: { open: (path: string, line: number) => void; link: (path: string, hit: MentionHit) => Promise<void> },
) {
  if (!items) {
    count.textContent = '';
    return list.replaceChildren();
  }
  count.textContent = items.length >= MAX_NOTES ? `${MAX_NOTES}+` : items.length ? String(items.length) : '';
  if (!items.length) return list.replaceChildren(h('div', { className: 'none' }, L('Bağlantısız anma yok.')));
  list.replaceChildren(
    ...items.map((m) =>
      h(
        'div',
        { className: 'item mention', title: m.path, onclick: () => on.open(m.path, m.lines[0]?.line ?? 0) },
        h('div', { className: 'title' }, noteName(m.path)),
        ...m.lines.map((hit) => {
          const to = hit.offset + hit.match.length;
          const btn = h(
            'button',
            {
              className: 'mention-link',
              title: L('Bu anmayı bağlantıya çevir'),
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                btn.disabled = true;
                void on.link(m.path, hit).finally(() => (btn.disabled = false));
              },
            },
            L('Bağla'),
          );
          return h(
            'div',
            {
              className: 'line mention-line',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                on.open(m.path, hit.line);
              },
            },
            h(
              'span',
              { className: 'mention-text', title: hit.text },
              hit.text.slice(0, hit.offset),
              h('mark', {}, hit.text.slice(hit.offset, to)),
              hit.text.slice(to),
            ),
            btn,
          );
        }),
      ),
    ),
  );
  if (items.length >= MAX_NOTES) {
    list.append(h('div', { className: 'mention-more' }, L`İlk ${MAX_NOTES} not gösteriliyor.`));
  }
}
