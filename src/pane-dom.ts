// Bir bölmenin (yaprağın) iskeleti: sekme çubuğu, başlık (gezinme, not adı, görünüm düğmeleri) ve sahne
// (editör + önizleme, boş ekran, bırakma katmanı). Davranışı main.ts bağlar.
import { L } from './i18n';
import { icon, logo } from './icons';
import { h } from './ui';

let logoSeq = 0;

const btn = (cls: string, name: string, title: string) => {
  const b = h('button', { className: 'icon-btn ' + cls, title });
  b.append(icon(name));
  return b;
};

export function buildPaneDom(id: string) {
  const tabsEl = h('div', { className: 'tabs-strip' });
  const tabNew = btn('tab-new', 'plus', L('Yeni sekme (Ctrl+T)'));
  const tabbar = h('div', { className: 'tabbar' }, tabsEl, tabNew, h('span', { className: 'spacer' }));

  const navBack = btn('nav-back', 'arrow-left', L('Geri (Alt+←)'));
  const navFwd = btn('nav-fwd', 'arrow-right', L('İleri (Alt+→)'));
  const dirEl = h('span', { className: 'note-dir' });
  const titleEl = h('span', { className: 'note-title', title: L('Yeniden adlandırmak için tıkla') });
  const stateEl = h('span', { className: 'save-state' });
  const crumbs = h('div', { className: 'crumbs' }, dirEl, titleEl, stateEl);
  const mode = (m: string, label: string, title: string) => h('button', { title, dataset: { mode: m } }, label);
  const modeBtns = h(
    'div',
    { className: 'mode-btns segmented' },
    mode('live', L('Canlı'), L('Canlı önizleme: yazarken işlenmiş görünüm (Ctrl+E ile değiştir)')),
    mode('edit', L('Kaynak'), L('Ham Markdown')),
    mode('split', L('Bölünmüş'), L('Editör ve önizleme yan yana')),
    mode('preview', L('Oku'), L('Yalnız okuma')),
  );
  const splitBtn = btn('pane-split', 'columns', L('Sağa böl: bu notu yeni bir bölmede aç'));
  const menuBtn = btn('pane-menu', 'more', L('Bölme menüsü'));
  const closeBtn = btn('pane-close', 'x', L('Bölmeyi kapat'));
  const head = h('div', { className: 'pane-head' }, navBack, navFwd, crumbs, modeBtns, splitBtn, menuBtn, closeBtn);

  const editorEl = h('div', { className: 'editor' });
  const previewEl = h('div', { className: 'preview markdown' });
  const workspace = h('div', { className: 'workspace' }, editorEl, previewEl);
  const action = (cmd: string, label: string, ...keys: string[]) =>
    h('button', { dataset: { cmd } }, h('span', {}, label), ...keys.map((k) => h('kbd', {}, k)));
  const emptyLogo = h('div', { className: 'empty-logo' });
  emptyLogo.innerHTML = logo('logo-empty-' + ++logoSeq);
  const emptyActions = h(
    'div',
    { className: 'empty-actions' },
    action('new', L('Yeni not'), 'Ctrl', 'N'),
    action('switch', L('Nota git'), 'Ctrl', 'O'),
    action('tab', L('Yeni sekme'), 'Ctrl', 'T'),
    action('palette', L('Komut paleti'), 'Ctrl', 'P'),
    action('daily', L('Bugünün notu'), 'Ctrl', 'Shift', 'D'),
    action('graph', L('Graf görünümü'), 'Ctrl', 'Shift', 'G'),
  );
  const emptyEl = h('div', { className: 'empty' }, emptyLogo, h('h2', {}, L('Açık not yok')), emptyActions);
  // Sekme sürüklenirken sahneyi örter: kenara bırakınca böler, ortaya bırakınca sekmeyi bu bölmeye taşır.
  const dropEl = h('div', { className: 'drop-zone' });
  const stage = h('div', { className: 'stage' }, workspace, emptyEl, dropEl);

  const el = h('section', { className: 'leaf', dataset: { pane: id } }, tabbar, head, stage);
  return {
    el, tabbar, tabsEl, tabNew, head, navBack, navFwd, crumbs, dirEl, titleEl, stateEl, modeBtns, splitBtn, menuBtn, closeBtn,
    stage, workspace, editorEl, previewEl, emptyEl, emptyActions, dropEl,
  };
}
export type PaneDom = ReturnType<typeof buildPaneDom>;

/**
 * Eski tek bölmeli düzenin kimlikleri: ilk bölmenin öğeleri `#editor`, `#tabs`, `#preview`… kimliklerini,
 * ikinci bölmeninkiler eski yan bölme kimliklerini (`#side-pane`, `#side-editor`…) taşır. Stil sınıflarla
 * verilir; kimlikler kullanıcı CSS parçacıkları, eklentiler ve otomasyon için korunur.
 */
export const FIRST_IDS: Partial<Record<keyof PaneDom, string>> = {
  tabbar: 'tabbar', tabsEl: 'tabs', tabNew: 'tab-new', head: 'topbar', navBack: 'nav-back', navFwd: 'nav-fwd', crumbs: 'crumbs',
  dirEl: 'note-dir', titleEl: 'note-title', stateEl: 'save-state', modeBtns: 'mode-btns', splitBtn: 'side-btn',
  stage: 'stage', workspace: 'workspace', editorEl: 'editor', previewEl: 'preview', emptyEl: 'empty',
};
export const SECOND_IDS: Partial<Record<keyof PaneDom, string>> = {
  el: 'side-pane', editorEl: 'side-editor', titleEl: 'side-title', stateEl: 'side-state', navBack: 'side-back', closeBtn: 'side-close',
};
