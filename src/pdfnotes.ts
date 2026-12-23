// PDF vurgularının saklandığı not (shared/pdfnotes.js biçimi): bulma, oluşturma, düzenleme.
// PDF dosyasının kendisine hiçbir zaman yazılmaz.
import { isEncrypted } from '../shared/crypt.js';
import { basename } from '../shared/links.js';
import { addHighlight, newHighlightId, newSidecar, parseHighlights, removeHighlight, retarget, sidecarPath, sidecarSource, updateHighlight } from '../shared/pdfnotes.js';
import { L } from './i18n';
import type { PdfViewHost } from './pdfview';

export interface PdfRect {
  page: number;
  rect: [number, number, number, number];
}
export interface PdfHighlight {
  id: string;
  color: string;
  page: number;
  rects: PdfRect[];
  quote: string;
  comment: string;
}

export interface PdfNotesHost {
  /** Notun güncel metni: açıksa editördeki, değilse diskteki; okunamıyorsa null. */
  read(path: string): Promise<string | null>;
  /** Notu değiştirir: açıksa editör üzerinden (geri alınabilir), değilse dosyaya yazarak. */
  edit(path: string, change: (text: string) => string): Promise<void>;
  /** Yeni not oluşturur (varsa dokunmaz) ve kasayı yeniler. */
  create(path: string, text: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  exists(path: string): boolean;
  resolve(target: string, from: string): string | null;
  /** Vurguyu notta gösterir. */
  open(note: string, blockId: string, pdf: string): void;
}

export function createPdfNotes(host: PdfNotesHost) {
  const api = window.api;
  /** Aynı PDF'e art arda eklenen vurgular birbirinin üzerine yazmasın. */
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  /** PDF'in `from` notundan yazılacak bağlantı hedefi: adı yetiyorsa yalnız ad, değilse tam yol. */
  const linkTo = (pdf: string, from: string) => (host.resolve(basename(pdf), from) === pdf ? basename(pdf) : pdf);

  /** PDF'in vurgu notu: önce olağan yerinde, sonra PDF'e bağlanan notlar arasında aranır (not taşınmış olabilir). */
  async function find(pdf: string): Promise<{ path: string; text: string } | null> {
    const usual = sidecarPath(pdf);
    const linked = await api.backlinks(pdf).catch(() => []);
    for (const path of new Set([...(host.exists(usual) ? [usual] : []), ...linked.map((b) => b.path)])) {
      const text = await host.read(path);
      const source = text == null ? null : sidecarSource(text);
      if (source && host.resolve(source, path) === pdf) return { path, text: text! };
    }
    return null;
  }

  async function change(pdf: string, fn: (text: string) => string) {
    const note = await find(pdf);
    if (!note) throw new Error(L('Vurgu notu bulunamadı.'));
    await host.edit(note.path, fn);
  }

  const viewHost: PdfViewHost = {
    read: (path) => api.readBytes(path),
    async highlights(pdf) {
      const note = await find(pdf);
      return note ? (parseHighlights(note.text) as PdfHighlight[]) : [];
    },
    add: (pdf, hl) =>
      inOrder(async () => {
        const id = newHighlightId();
        const note = await find(pdf);
        if (note) await host.edit(note.path, (text) => addHighlight(text, { ...hl, id }, linkTo(pdf, note.path)));
        else {
          // Olağan ad başka bir notta kullanılıyorsa üzerine yazılmaz; numaralı ad alınır.
          const usual = sidecarPath(pdf);
          if (host.exists(usual) && isEncrypted(await host.read(usual))) throw new Error(L('Vurgu notu şifreli; vurgu eklemek için şifresini kaldır ya da adını değiştir.'));
          let path = usual;
          for (let i = 2; host.exists(path); i++) path = usual.replace(/\.md$/, ` ${i}.md`);
          const link = linkTo(pdf, path);
          await host.create(path, addHighlight(newSidecar(pdf, link), { ...hl, id }, link));
        }
        return id;
      }),
    update: (pdf, id, patch) => inOrder(() => change(pdf, (text) => updateHighlight(text, id, patch))),
    remove: (pdf, id) => inOrder(() => change(pdf, (text) => removeHighlight(text, id))),
    openNote: (pdf, id) => void find(pdf).then((note) => note && host.open(note.path, id, pdf)),
    link: (pdf, fragment, page) => `[[${linkTo(pdf, '')}#${fragment}|${L`${basename(pdf).replace(/\.pdf$/i, '')}, s. ${page}`}]]`,
    openExternal: (url) => void api.openExternal(url),
  };

  return {
    viewHost,
    /** Yeniden adlandırmadan ÖNCE çağrılır; dönen işlev adlandırma bitince not adını ve bağlantıları yeni yola uyarlar. */
    async moving(from: string, to: string): Promise<() => Promise<void>> {
      const note = /\.pdf$/i.test(from) ? await find(from) : null;
      if (!note) return async () => {};
      return async () => {
        let path = note.path;
        // Not hâlâ olağan adındaysa PDF'le birlikte adlanır/taşınır; elle adlandırılmışsa yerinde kalır.
        const next = sidecarPath(to);
        if (path === sidecarPath(from) && path !== next && !host.exists(next)) {
          await host.rename(path, next);
          path = next;
        }
        await host.edit(path, (text) => retarget(text, linkTo(to, path)));
      };
    },
  };
}
