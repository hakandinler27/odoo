// Matematik (KaTeX) ve diyagram (Mermaid) çizimi; okuma görünümü ile canlı önizleme ortak kullanır.
import katex from 'katex';
import { L } from './i18n';

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** LaTeX -> HTML. Hatalı ifade kırmızı gösterilir, hata fırlatılmaz. */
export function mathHtml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' });
  } catch (err) {
    return `<span class="math-error" title="${escapeHtml(String((err as Error).message ?? err))}">${escapeHtml(tex)}</span>`;
  }
}

/** Satır içi matematik: `$x^2$`. Açılıştan sonra / kapanıştan önce boşluk olmaz, kapanışı rakam izlemez ("5$ ve 10$" para sayılır). */
export const INLINE_MATH_RE = /(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<![\s\\])\$(?![\d$])/g;

// Mermaid büyük bir kitaplık; ilk diyagramla birlikte yüklenir.
let lib: Promise<typeof import('mermaid')> | null = null;
let seq = 0;
const cache = new Map<string, string>();

/** Mermaid kaynağını çizip öğeye yerleştirir. Aynı kaynak (ve tema) için sonuç önbellekten gelir. */
export async function renderDiagram(el: HTMLElement, source: string): Promise<void> {
  // Yazdırılacak içerik (#print-root) uygulama teması ne olursa olsun açık renkli çizilir.
  const theme = el.closest('#print-root') || document.documentElement.dataset.theme === 'light' ? 'default' : 'dark';
  const key = theme + '\n' + source;
  let svg = cache.get(key);
  if (svg == null) {
    const id = `mermaid-${++seq}`;
    try {
      const mermaid = (await (lib ??= import('mermaid'))).default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: 'inherit' });
      svg = (await mermaid.render(id, source)).svg;
      if (cache.size > 200) cache.clear();
      cache.set(key, svg);
    } catch (err) {
      document.getElementById(id)?.remove();
      document.getElementById('d' + id)?.remove();
      el.classList.add('diagram-error');
      el.textContent = L`Diyagram çizilemedi: ${String((err as Error).message ?? err).split('\n')[0]}`;
      return;
    }
  }
  el.classList.remove('diagram-error');
  el.innerHTML = svg;
}

/** İşlenmiş Markdown içindeki diyagram yer tutucularını doldurur. */
export function fillDiagrams(root: HTMLElement): Promise<unknown> {
  return Promise.all(
    [...root.querySelectorAll<HTMLElement>('.diagram[data-diagram]:not([data-done])')].map((el) => {
      el.dataset.done = '1';
      return renderDiagram(el, el.dataset.diagram!);
    }),
  );
}
