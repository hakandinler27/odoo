// Ekran klavyesinin üstündeki biçimlendirme çubuğu. Editöre CodeMirror'ın kendi API'siyle dokunur;
// hangi editöre uygulanacağı en son odaklanılan `.cm-editor` öğesinden bulunur.
import { startCompletion } from '@codemirror/autocomplete';
import { redo, undo } from '@codemirror/commands';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { L } from '../../shared/i18n.js';
import { indent, outdent } from '../blocks';
import { h } from '../ui';

type Action = (view: EditorView) => void;

/** Seçimi işaretle sarar; zaten sarılıysa işareti kaldırır. Seçim yoksa imleci işaretlerin arasına koyar. */
const wrap =
  (mark: string): Action =>
  (view) => {
    const n = mark.length;
    view.dispatch(
      view.state.changeByRange((range) => {
        const doc = view.state.doc;
        const inside = doc.sliceString(range.from, range.to);
        const around = doc.sliceString(Math.max(0, range.from - n), range.from) === mark && doc.sliceString(range.to, range.to + n) === mark;
        if (around) {
          return {
            changes: [{ from: range.from - n, to: range.from }, { from: range.to, to: range.to + n }],
            range: EditorSelection.range(range.from - n, range.to - n),
          };
        }
        return {
          changes: { from: range.from, to: range.to, insert: mark + inside + mark },
          range: EditorSelection.range(range.from + n, range.to + n),
        };
      }),
      { userEvent: 'input', scrollIntoView: true },
    );
  };

/** Seçimdeki her satırın başındaki öneki `next` ile hesaplanan yenisiyle değiştirir. */
const linePrefix =
  (re: RegExp, next: (match: RegExpExecArray | null) => string): Action =>
  (view) => {
    const doc = view.state.doc;
    const changes = [];
    const seen = new Set<number>();
    for (const range of view.state.selection.ranges) {
      for (let n = doc.lineAt(range.from).number; n <= doc.lineAt(range.to).number; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = doc.line(n);
        const indent = /^\s*/.exec(line.text)![0].length;
        const m = re.exec(line.text.slice(indent));
        // Yalnız değişen karakterler yazılır (ortak baş ve son korunur): imlecin yanındaki metin yerinde kalır.
        const old = m ? m[0] : '';
        const fresh = next(m);
        let head = 0;
        while (head < old.length && head < fresh.length && old[head] === fresh[head]) head++;
        let tail = 0;
        while (tail < old.length - head && tail < fresh.length - head && old[old.length - 1 - tail] === fresh[fresh.length - 1 - tail]) tail++;
        const at = line.from + indent;
        if (old !== fresh) changes.push({ from: at + head, to: at + old.length - tail, insert: fresh.slice(head, fresh.length - tail) });
      }
    }
    // İmleç eklenen önekin arkasında kalsın (boş satırda önek imlecin önüne geçmesin).
    const set = view.state.changes(changes);
    view.dispatch({ changes: set, selection: view.state.selection.map(set, 1), userEvent: 'input', scrollIntoView: true });
  };

// Başlık: yok → # → ## → ### → yok
const heading = linePrefix(/^(#{1,6})\s+/, (m) => (!m ? '# ' : m[1].length >= 3 ? '' : '#'.repeat(m[1].length + 1) + ' '));
// Liste: madde işaretini (ve varsa görev kutusunu) ekler/kaldırır.
const bullet = linePrefix(/^[-*+]\s+(\[[ xX]\]\s+)?/, (m) => (m ? '' : '- '));
// Görev: düz satır ya da liste maddesi → görev; görev → düz satır.
const task = linePrefix(/^(?:[-*+]\s+)?(\[[ xX]\]\s+)?/, (m) => (m?.[1] ? '' : '- [ ] '));

const insert =
  (text: string, complete = false): Action =>
  (view) => {
    view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type', scrollIntoView: true });
    if (complete) startCompletion(view);
  };

/** `[[`: seçim varsa onu bağlantıya çevirir; yoksa `[[` yazıp not önerilerini açar. */
const wikilink: Action = (view) => {
  const sel = view.state.selection.main;
  if (!sel.empty) return wrapPair('[[', ']]')(view);
  insert('[[', true)(view);
};
const wrapPair =
  (open: string, close: string): Action =>
  (view) =>
    view.dispatch(
      view.state.changeByRange((range) => ({
        changes: [{ from: range.from, insert: open }, { from: range.to, insert: close }],
        range: EditorSelection.range(range.from + open.length, range.to + open.length),
      })),
      { userEvent: 'input', scrollIntoView: true },
    );

const BUTTONS: { id: string; label: string; title: string; run: Action; cls?: string }[] = [
  { id: 'undo', label: '↶', title: L('Geri al'), run: (v) => void undo(v) },
  { id: 'redo', label: '↷', title: L('Yinele'), run: (v) => void redo(v) },
  { id: 'bold', label: 'B', title: L('Kalın'), run: wrap('**'), cls: 'b' },
  { id: 'italic', label: 'I', title: L('İtalik'), run: wrap('*'), cls: 'i' },
  { id: 'heading', label: 'H', title: L('Başlık (düzeyi değiştir)'), run: heading },
  { id: 'list', label: '•', title: L('Liste'), run: bullet },
  { id: 'task', label: '☐', title: L('Görev'), run: task },
  { id: 'link', label: '[[', title: L('Not bağlantısı'), run: wikilink },
  { id: 'tag', label: '#', title: L('Etiket'), run: insert('#', true) },
  { id: 'outdent', label: '⇤', title: L('Girintiyi azalt'), run: (v) => void outdent(v) },
  { id: 'indent', label: '⇥', title: L('Girintiyi artır'), run: (v) => void indent(v) },
  { id: 'hide', label: '⌄', title: L('Klavyeyi kapat'), run: (v) => v.contentDOM.blur() },
];

/** Çubuğu kurar ve `main` içinde durum çubuğunun üstüne yerleştirir. Editör odaktayken görünür. */
export function setupToolbar(main: HTMLElement, before: HTMLElement | null) {
  let view: EditorView | null = null;
  const bar = h('div', { id: 'm-toolbar', hidden: true });
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', L('Biçimlendirme'));
  for (const b of BUTTONS) {
    const btn = h('button', { type: 'button', title: b.title, className: b.cls ?? '', dataset: { act: b.id } }, b.label);
    btn.setAttribute('aria-label', b.title);
    bar.append(btn);
  }
  // Düğmeye dokunmak editörün odağını (ve ekran klavyesini) kaçırmasın.
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('pointerdown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    const action = BUTTONS.find((b) => b.id === id);
    if (!action || !view?.dom.isConnected) return;
    if (id !== 'hide' && !view.hasFocus) view.focus();
    action.run(view);
    // Android'de CodeMirror Enter/Backspace'i tuş olayından değil tarayıcının seçim ve DOM değişikliğinden
    // okur. Dışarıdan yapılan bir değişiklikten sonra sakladığı seçim konumu eskiyebiliyor; o zaman Enter
    // satırı ekleyip imleci eski satırda bırakıyor (Android öykünmesinde gözlendi). Odağı bırakıp geri almak
    // bu kaydı sıfırlar; CodeMirror aynı yolu Android'deki başka klavye sorunları için kendisi de kullanır.
    if (id !== 'hide') {
      view.contentDOM.blur();
      view.focus();
    }
  });
  main.insertBefore(bar, before);

  const sync = () => {
    const active = document.activeElement?.closest<HTMLElement>('.cm-editor');
    const found = active ? EditorView.findFromDOM(active) : null;
    // Yalnız not editörleri: tablo hücresi, özellik alanı gibi iç içe küçük editörler ve salt okunur görünümler hariç.
    const editable = !!found && found.state.facet(EditorView.editable) && !!active!.closest('#editor, .side-editor');
    if (editable) view = found;
    bar.hidden = !editable;
    document.documentElement.classList.toggle('m-editing', editable);
  };
  document.addEventListener('focusin', sync);
  document.addEventListener('focusout', () => setTimeout(sync, 0));
  return bar;
}
