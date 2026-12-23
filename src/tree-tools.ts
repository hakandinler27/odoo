// Dosya ağacının üstündeki araç çubuğu: sıralama menüsü ile "tümünü daralt / genişlet".
// Sıralamanın kendisi shared/tree-sort.js içindedir; seçim kasa başına localStorage'da tutulur.
import { L } from './i18n';
import { DEFAULT_TREE_SORT, isTreeSort, sortTree, TREE_SORTS } from '../shared/tree-sort.js';
import { icon } from './icons';
import './styles/bookmarks.css';
import type { TreeNode } from './types';
import { contextMenu, h, quickPick } from './ui';

export interface TreeToolsHost {
  vaultRoot(): string | null;
  /** Sıralama değişti: ağaç yeniden çizilmeli. */
  changed(): void;
  collapseAll(): void;
  expandAll(): void;
}

const ICONS = {
  sort: '<path d="M4 7h10M4 12h7M4 17h4M17 6v12M14 15l3 3 3-3"/>',
  collapse: '<path d="M7 4l5 5 5-5M7 20l5-5 5 5"/>',
  expand: '<path d="M7 9l5-5 5 5M7 15l5 5 5-5"/>',
};
function glyph(paths: string) {
  const svg = icon('', 15);
  svg.innerHTML = paths;
  return svg;
}

export function createTreeTools(tree: HTMLElement, host: TreeToolsHost) {
  const key = () => 'treeSort:' + (host.vaultRoot() ?? '');
  const current = (): string => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key()) ?? 'null');
      return isTreeSort(v) ? (v as string) : DEFAULT_TREE_SORT;
    } catch {
      return DEFAULT_TREE_SORT;
    }
  };
  const labelOf = (id: string) => TREE_SORTS.find(([s]) => s === id)?.[1] ?? '';
  const set = (id: string) => {
    localStorage.setItem(key(), JSON.stringify(id));
    host.changed();
  };

  const label = h('span', { className: 'tree-sort-label' });
  const button = (id: string, title: string, paths: string, run: (e: MouseEvent) => void) => {
    const b = h('button', { id, className: 'icon-btn', title, onclick: run });
    b.append(glyph(paths));
    return b;
  };
  const sortBtn = button('tree-sort', L('Sıralama'), ICONS.sort, (e) =>
    contextMenu(
      e,
      TREE_SORTS.map(([id, text]) => ({ label: (id === current() ? '✓ ' : '\u2003 ') + text, run: () => set(id) })),
    ),
  );
  const bar = h(
    'div',
    { id: 'tree-tools' },
    label,
    button('tree-collapse', L('Tümünü daralt'), ICONS.collapse, () => host.collapseAll()),
    button('tree-expand', L('Tümünü genişlet'), ICONS.expand, () => host.expandAll()),
    sortBtn,
  );
  tree.before(bar);

  // Aynı ağaç aynı ölçütle yeniden istenirse (her çizimde) önceki sonuç kullanılır.
  let cache: { nodes: TreeNode[]; sort: string; out: TreeNode[] } | null = null;

  return {
    /** Ağacı kasanın seçili ölçütüne göre sıralanmış döndürür. */
    sorted(nodes: TreeNode[]): TreeNode[] {
      const sort = current();
      label.textContent = labelOf(sort);
      sortBtn.dataset.sort = sort;
      bar.hidden = !nodes.length;
      if (cache?.nodes !== nodes || cache.sort !== sort) cache = { nodes, sort, out: sortTree(nodes, sort) as TreeNode[] };
      return cache.out;
    },
    commands: [
      {
        id: 'tree-sort',
        label: L('Dosya ağacı: sıralamayı değiştir…'),
        async run() {
          const res = await quickPick(
            L('Sıralama…'),
            TREE_SORTS.map(([id, text]) => ({ label: text, detail: id === current() ? L('seçili') : '', value: id })),
            { create: false },
          );
          if (res && 'value' in res) set(res.value);
        },
      },
      { id: 'tree-collapse', label: L('Dosya ağacı: tümünü daralt'), run: () => host.collapseAll() },
      { id: 'tree-expand', label: L('Dosya ağacı: tümünü genişlet'), run: () => host.expandAll() },
    ],
  };
}
