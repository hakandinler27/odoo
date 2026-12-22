// Biçimli yapıştırma: tarayıcıdan kopyalanan HTML, editöre Markdown olarak girer (dönüştürücü: shared/html-md.js).
// Ctrl+Shift+V, kod blokları, frontmatter ve düz metinler olduğu gibi yapıştırılır.
import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { hasFormatting, htmlToMarkdown } from '../shared/html-md.js';
import { cleanText, findFirst, parseHtml, textOf } from '../shared/html.js';
import { prefs } from './settings';

/** Bundan büyük HTML dönüştürülmez (arayüz beklemesin); düz metni yapıştırılır. */
const MAX_HTML = 2_000_000;

/** Shift basılıyken yapıştırma (Ctrl+Shift+V) düz metin demektir; tarayıcı olayı bunu bildirmez, tuş izlenir. */
let shift = false;
if (typeof window !== 'undefined') {
  const track = (e: KeyboardEvent) => (shift = e.shiftKey);
  window.addEventListener('keydown', track, true);
  window.addEventListener('keyup', track, true);
  window.addEventListener('blur', () => (shift = false));
}

function inCode(view: EditorView): boolean {
  const { state } = view;
  return state.selection.ranges.some((r) => {
    // Notun başındaki "---" ile kapanışı arası.
    if (/^---\s*$/.test(state.doc.line(1).text) && r.from > 3) {
      let end = 0;
      for (let n = 2; n <= Math.min(state.doc.lines, 500) && !end; n++) if (/^(?:---|\.\.\.)\s*$/.test(state.doc.line(n).text)) end = state.doc.line(n).to;
      if (end && r.from <= end) return true;
    }
    for (let node: any = syntaxTree(state).resolveInner(r.from, -1); node; node = node.parent) if (/^(?:FencedCode|CodeBlock|CodeText|InlineCode)$/.test(node.name)) return true;
    return false;
  });
}

/** Panodaki HTML'in Markdown karşılığı; düz metin yapıştırılmalıysa null. */
export function pastedMarkdown(data: DataTransfer, view: EditorView): string | null {
  if (shift || !prefs().pasteMarkdown) return null;
  // Kod editörleri (VS Code) renklendirme için HTML verir; içerik düz metindir.
  if ([...data.types].includes('vscode-editor-data')) return null;
  const html = data.getData('text/html');
  if (!html || html.length > MAX_HTML || inCode(view)) return null;
  const root = parseHtml(html);
  if (!hasFormatting(root)) return null;
  // Yalnız bir görsel kopyalandıysa (tarayıcıda "Resmi kopyala") dosya olarak eklenir.
  if (!cleanText(textOf(root)) && data.files.length) return null;
  const source = findFirst(root, 'body') ?? root;
  const md = htmlToMarkdown(source, {
    styles: true,
    // data: görseller nota gömülmez; göreli adreslerin kökü panoda bulunmaz.
    image: (src: string) => (/^https?:\/\//i.test(src) ? undefined : null),
  }).trim();
  return md || null;
}
