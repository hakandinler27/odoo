// Yakınlaşma durumu: notun yalnız bir bölümünün (başlık ya da liste öğesi) gösterildiği aralık. Belge değişmez;
// gerisi yalnız görünümde gizlenir, bu yüzden kaydedilen metin her zaman notun tamamıdır.
import { EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

export interface Zoom {
  /** Gösterilen ilk satırın başı ve son satırın sonu. */
  from: number;
  to: number;
  /** Belgenin uzunluğu (süslemeler yalnız bu değerden hesaplanabilsin diye). */
  length: number;
}

export const setZoom = StateEffect.define<{ from: number; to: number } | null>();

const hidden = Decoration.replace({ block: true, inclusive: true });

export const zoomField = StateField.define<Zoom | null>({
  create: () => null,
  update(value, tr) {
    if (value && tr.docChanged) {
      const from = tr.newDoc.lineAt(tr.changes.mapPos(value.from, -1)).from;
      const to = tr.newDoc.lineAt(tr.changes.mapPos(value.to, 1)).to;
      value = from < to ? { from, to, length: tr.newDoc.length } : null;
    }
    for (const e of tr.effects) if (e.is(setZoom)) value = e.value && { ...e.value, length: tr.newDoc.length };
    return value;
  },
  // Gizlenen bölümdeki tablo, özellik paneli gibi blok süslemelerinden önce gelmeli.
  provide: (f) =>
    Prec.highest(
      EditorView.decorations.from(f, (z) => {
        if (!z) return Decoration.none;
        return Decoration.set([
          ...(z.from > 0 ? [hidden.range(0, z.from - 1)] : []),
          ...(z.to < z.length ? [hidden.range(z.to + 1, z.length)] : []),
        ]);
      }),
    ),
});

/**
 * Yakınlaşmışken imleç ve yazma gizli bölüme taşmaz: yön tuşları ve "tümünü seç" bölümde kalır, kenardaki
 * Backspace / Delete gizli satırlarla birleştirmez. Arama, anahat ya da geri alma gizli yere giderse
 * yakınlaşmadan çıkılır.
 */
export const zoomGuard = EditorState.transactionFilter.of((tr) => {
  const z = tr.startState.field(zoomField, false);
  if (!z || tr.effects.some((e) => e.is(setZoom)) || (!tr.docChanged && !tr.selection)) return tr;
  const event = tr.annotation(Transaction.userEvent) ?? '';
  let outside = false;
  tr.changes.iterChangedRanges((from, to) => void (outside ||= from < z.from || to > z.to));
  if (outside && /^(?:delete|move|input\.(?:type|paste|drop|indent))/.test(event)) return [];
  const leave = [tr, { effects: setZoom.of(null) }];
  // Olaysız değişiklikler (öteki bölmeden eşitleme, diskten yenileme) bölümü açık bırakır.
  if (outside && event) return leave;
  if (!tr.selection) return tr;
  const from = tr.changes.mapPos(z.from, -1);
  const to = tr.changes.mapPos(z.to, 1);
  const { main, ranges, mainIndex } = tr.newSelection;
  if (ranges.every((r) => r.from >= from && r.to <= to)) return tr;
  if (!event || event.startsWith('select.search')) return main.to < from || main.from > to ? leave : tr;
  const clamp = (pos: number) => Math.max(from, Math.min(to, pos));
  return [tr, { selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(clamp(r.anchor), clamp(r.head))), mainIndex), sequential: true }];
});
