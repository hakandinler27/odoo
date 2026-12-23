import { L, locale } from './i18n';
import './styles/history.css';
import type { DeletedNote, HistoryEntry } from './types';
import { confirmDialog, h, openModal, toast } from './ui';

/** Pencerenin ana uygulamadan istedikleri (main.ts sağlar). */
export interface HistoryHost {
  /** Komutun uygulandığı bölmedeki not. */
  currentPath(): string | null;
  currentText(): string;
  /** Editördeki metni geri alınabilir bir düzenleme olarak değiştirir; kayıt normal yoldan yapılır. */
  replaceText(text: string): void;
  /** Kasa görünümünü (dosya ağacı, indeks) yeniler. */
  refresh(): Promise<unknown>;
  open(path: string): Promise<unknown> | unknown;
}

const api = window.api;

const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
const dirName = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

const dateTime = (time: number) => new Date(time).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });

/** "12 dk önce" gibi göreli yaş. */
export function ago(time: number, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - time) / 60000);
  if (min < 1) return L('az önce');
  if (min < 60) return L`${min} dk önce`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return L`${hours} sa önce`;
  return L`${Math.floor(hours / 24)} gün önce`;
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString(locale(), { maximumFractionDigits: 1 })} KB`;
  return `${(kb / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`;
}

/**
 * Satır tabanlı basit fark: `a`nın (eski sürüm) `b`de (şimdiki metin) bulunmayan satırlarını işaretler,
 * `b`de olup `a`da olmayan satırları sayar. Ortak baş ve son atıldıktan sonra kalan kısım küçükse
 * en uzun ortak alt dizi, büyükse yalnızca "bu satır ötekinde geçiyor mu" karşılaştırması yapılır.
 */
export function diffLines(a: string[], b: string[]): { only: boolean[]; missing: number } {
  const only = new Array<boolean>(a.length).fill(false);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  const n = endA - start;
  const m = endB - start;
  let missing = 0;
  if (n * m > 1_000_000) {
    const count = new Map<string, number>();
    for (let j = start; j < endB; j++) count.set(b[j], (count.get(b[j]) ?? 0) + 1);
    let common = 0;
    for (let i = start; i < endA; i++) {
      const left = count.get(a[i]) ?? 0;
      if (left > 0) (count.set(a[i], left - 1), common++);
      else only[i] = true;
    }
    return { only, missing: m - common };
  }
  // lcs[i * w + j]: a[start+i..] ile b[start+j..] arasındaki en uzun ortak alt dizinin boyu.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] =
        a[start + i] === b[start + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) (i++, j++);
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) only[start + i++] = true;
    else (j++, missing++);
  }
  while (i < n) only[start + i++] = true;
  return { only, missing: missing + (m - j) };
}

/** replaceChildren'ın boş (null/false) çocukları atlayan biçimi. */
const fill = (el: HTMLElement, ...children: (Node | string | null | false)[]) =>
  el.replaceChildren(...children.filter((c): c is Node | string => !!c));

/** Listede ok tuşlarıyla gezinme; seçim değişince `pick` çağrılır. */
function listKeys(el: HTMLElement, count: () => number, current: () => number, pick: (i: number) => void, enter?: () => void) {
  el.tabIndex = 0;
  el.addEventListener('keydown', (e) => {
    const last = count() - 1;
    if (last < 0) return;
    const to =
      e.key === 'ArrowDown' ? Math.min(current() + 1, last) :
      e.key === 'ArrowUp' ? Math.max(current() - 1, 0) :
      e.key === 'Home' ? 0 :
      e.key === 'End' ? last :
      -1;
    if (to >= 0) {
      e.preventDefault();
      if (to !== current()) pick(to);
    } else if (e.key === 'Enter' && enter) {
      e.preventDefault();
      enter();
    }
  });
}

/** Açık notun saklanan eski sürümleri. */
export function noteHistoryDialog(host: HistoryHost) {
  const path = host.currentPath();
  if (!path) return toast(L('Önce bir not aç.'));
  openHistory(host, path);
}

/** Geçmişi olup kasada artık bulunmayan notlar. */
export function deletedNotesDialog(host: HistoryHost) {
  openHistory(host, null);
}

function openHistory(host: HistoryHost, notePath: string | null) {
  const deletedMode = notePath === null;
  openModal(
    (close) => {
      const title = h('h4', { className: 'history-title' });
      const body = h('div', { className: 'history-body' });
      const actions = h('div', { className: 'actions' });
      const modal = h('div', { className: 'modal history' }, title, body, actions);
      // Pencerede odak hep içeride kalsın ki Esc çalışsın.
      modal.tabIndex = -1;
      const closeBtn = () => h('button', { onclick: close }, L('Kapat'));
      const grow = () => h('span', { className: 'history-grow' });
      const empty = (text: string, hint: string) =>
        h('div', { className: 'history-empty' }, h('div', {}, text), h('div', { className: 'hint' }, hint));
      /** Yavaş bir yanıt, bu arada değişmiş görünümün üzerine yazmasın. */
      let turn = 0;

      async function showNotes() {
        const mine = ++turn;
        title.replaceChildren(L('Dosya kurtarma — silinen notlar'));
        actions.replaceChildren(closeBtn());
        let notes: DeletedNote[] = [];
        try {
          notes = await api.deletedNotes();
        } catch (err) {
          toast(message(err), 'error');
        }
        if (mine !== turn) return;
        if (!notes.length) {
          body.replaceChildren(
            empty(L('Silinmiş not yok.'), L('Uygulamadan çöp kutusuna taşınan notların son hâli burada tutulur ve buradan geri getirilebilir.')),
          );
          return modal.focus();
        }
        let sel = 0;
        const list = h('div', { className: 'history-notes' });
        const draw = () => {
          list.replaceChildren(
            ...notes.map((n, i) =>
              h(
                'div',
                {
                  className: 'history-note' + (i === sel ? ' sel' : ''),
                  title: n.path,
                  dataset: { path: n.path },
                  onclick: () => void showSnapshots(n.path),
                },
                h('span', { className: 'name' }, baseName(n.path)),
                h('span', { className: 'dir' }, dirName(n.path)),
                h('span', { className: 'meta', title: new Date(n.time).toLocaleString(locale()) }, L`${ago(n.time)} · ${n.count} sürüm`),
              ),
            ),
          );
          list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
        };
        listKeys(list, () => notes.length, () => sel, (i) => ((sel = i), draw()), () => void showSnapshots(notes[sel].path));
        draw();
        body.replaceChildren(list);
        list.focus();
      }

      async function showSnapshots(path: string) {
        const mine = ++turn;
        fill(
          title,
          deletedMode ? h('button', { className: 'history-back', title: L('Silinen notlara dön'), onclick: () => void showNotes() }, L('‹ Geri')) : null,
          h('span', {}, deletedMode ? L('Silinen not') : L('Dosya kurtarma')),
          h('span', { className: 'history-name' }, baseName(path)),
          h('span', { className: 'history-dir' }, dirName(path)),
        );
        actions.replaceChildren(closeBtn());
        let entries: HistoryEntry[] = [];
        try {
          entries = await api.listHistory(path);
        } catch (err) {
          toast(message(err), 'error');
        }
        if (mine !== turn) return;
        if (!entries.length) {
          body.replaceChildren(
            empty(
              L('Bu notun saklanmış eski sürümü yok.'),
              L('Notu düzenledikçe önceki hâlleri kendiliğinden saklanır: her yazma oturumunun başında ve uzun yazmalarda 5 dakikada bir (en çok 50 sürüm, 30 gün).'),
            ),
          );
          return modal.focus();
        }

        const texts = new Map<string, string>();
        let sel = 0;
        let showDiff = true;
        const list = h('div', { className: 'history-list' });
        const info = h('div', { className: 'history-info' });
        const preview = h('div', { className: 'history-preview' });
        const restoreBtn = h('button', { className: 'history-restore', onclick: () => void restore() }, deletedMode ? L('Notu geri getir') : L('Geri yükle'));
        const copyBtn = h('button', { className: 'history-copy', onclick: () => void copy() }, L('Kopyala'));
        const selectedText = () => texts.get(entries[sel].id);

        const drawList = () => {
          const now = Date.now();
          list.replaceChildren(
            ...entries.map((s, i) =>
              h(
                'div',
                {
                  className: 'history-row' + (i === sel ? ' sel' : ''),
                  title: new Date(s.time).toLocaleString(locale()),
                  dataset: { id: s.id },
                  onclick: () => {
                    select(i);
                    list.focus();
                  },
                },
                h('div', { className: 'when' }, dateTime(s.time)),
                h('div', { className: 'meta' }, h('span', {}, ago(s.time, now)), h('span', {}, size(s.size))),
              ),
            ),
          );
          list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
        };

        const drawPreview = () => {
          const s = entries[sel];
          const text = selectedText();
          restoreBtn.disabled = copyBtn.disabled = text === undefined;
          const head = h('span', {}, `${new Date(s.time).toLocaleString(locale())} · ${ago(s.time)} · ${size(s.size)}`);
          if (text === undefined) {
            info.replaceChildren(head);
            preview.replaceChildren(h('div', { className: 'history-loading' }, L('Yükleniyor…')));
            return;
          }
          const lines = text.split('\n');
          let marks: boolean[] | null = null;
          let summary: HTMLElement | null = null;
          if (!deletedMode) {
            const current = host.currentText();
            if (current === text) summary = h('span', { className: 'same' }, L('Şimdiki metinle aynı'));
            else {
              const d = diffLines(lines, current.split('\n'));
              const gone = d.only.filter(Boolean).length;
              if (showDiff) marks = d.only;
              summary = h(
                'span',
                { className: 'changes', title: L('Vurgulu satırlar bu sürümde var, şimdiki metinde yok.') },
                L`Şimdiki metinde olmayan ${gone} satır · sonradan eklenen ${d.missing} satır`,
              );
            }
          }
          fill(info, head, summary);
          preview.replaceChildren(
            ...lines.map((line, i) => h('div', { className: 'history-line' + (marks?.[i] ? ' diff' : '') }, line)),
          );
          preview.scrollTop = 0;
          preview.querySelector('.diff')?.scrollIntoView({ block: 'center' });
        };

        const select = (i: number) => {
          sel = i;
          for (const [k, row] of [...list.children].entries()) row.classList.toggle('sel', k === i);
          list.children[i]?.scrollIntoView({ block: 'nearest' });
          drawPreview();
          const id = entries[i].id;
          if (texts.has(id)) return;
          api.readHistory(path, id).then(
            (text) => {
              texts.set(id, text);
              if (mine === turn && entries[sel].id === id) drawPreview();
            },
            (err) => mine === turn && toast(message(err), 'error'),
          );
        };

        async function copy() {
          const text = selectedText();
          if (text === undefined) return;
          try {
            await navigator.clipboard.writeText(text);
            toast(L('Sürüm panoya kopyalandı'));
          } catch (err) {
            toast(message(err), 'error');
          }
        }

        async function restore() {
          const text = selectedText();
          if (text === undefined) return;
          if (deletedMode) {
            restoreBtn.disabled = true;
            try {
              // createNote var olan notun üzerine yazmaz; içerik tutmuyorsa o adda başka bir not vardır.
              const made = await api.createNote(path, text);
              if ((await api.readNote(made)) !== text) {
                restoreBtn.disabled = false;
                return toast(L`“${path}” adında bir not zaten var; üzerine yazılmadı.`, 'error');
              }
              close();
              await host.refresh();
              await host.open(made);
              toast(L`“${baseName(made)}” geri getirildi`);
            } catch (err) {
              restoreBtn.disabled = false;
              toast(message(err), 'error');
            }
            return;
          }
          if (host.currentPath() !== path) return toast(L('Açık not değişti; pencereyi yeniden aç.'), 'error');
          const current = host.currentText();
          if (current === text) return toast(L('Bu sürüm şimdiki metinle aynı.'));
          // Geri yüklemenin kendisi de geri alınabilsin: şimdiki metin önce sürüm olarak saklanır.
          await api.snapshotNote(path, current).catch(() => {});
          close();
          host.replaceText(text);
          toast(L('Eski sürüm geri yüklendi. Vazgeçmek için Ctrl+Z.'));
        }

        async function forget() {
          const ok = await confirmDialog(
            L`“${baseName(path)}” notunun saklanan ${entries.length} sürümü kalıcı olarak silinsin mi?`,
            L('Geçmişi sil'),
          );
          if (!ok) return;
          try {
            await api.removeHistory(path);
            toast(L('Geçmiş silindi'));
          } catch (err) {
            toast(message(err), 'error');
          }
          await (deletedMode ? showNotes() : showSnapshots(path));
        }

        const diffBox = h('input', { type: 'checkbox', checked: showDiff });
        diffBox.onchange = () => {
          showDiff = diffBox.checked;
          drawPreview();
        };
        listKeys(list, () => entries.length, () => sel, select);
        drawList();
        body.replaceChildren(list, h('div', { className: 'history-view' }, info, preview));
        fill(
          actions,
          h('button', { className: 'history-forget', onclick: () => void forget() }, L('Geçmişi sil')),
          deletedMode ? null : h('label', { className: 'history-difftoggle' }, diffBox, L('Farkları vurgula')),
          grow(),
          closeBtn(),
          copyBtn,
          restoreBtn,
        );
        select(0);
        list.focus();
      }

      queueMicrotask(() => modal.focus());
      void (notePath === null ? showNotes() : showSnapshots(notePath));
      return modal;
    },
    () => {},
  );
}
