// "İçe aktar…": kaynak seçimi → önizleme (sayılar, uyarılar) → ilerleme → rapor notu. Dönüştürme ana süreçte bir
// işçide yapılır (electron/importer.js); mobilde aynı kod uygulamanın içinde çalışır (src/mobile/importer.ts).
import { FORMATS } from '../shared/import/index.js';
import { L, locale } from './i18n';
import './styles/importer.css';
import type { ImportOptions, ImportResult, VaultInfo } from './types';
import { h, openModal, toast } from './ui';

export interface ImporterHost {
  vault(): VaultInfo | null;
  refresh(): Promise<void>;
  open(path: string): Promise<unknown>;
}

const HELP: [string, string][] = [
  ['Notion', L('Settings → Export all workspace content (Markdown & CSV); inen .zip')],
  ['Evernote', L('Not defterine sağ tık → Dışa aktar (.enex)')],
  ['Joplin', L('Dosya → Dışa aktar (JEX ya da RAW klasörü)')],
  ['Logseq', L('Graf klasörü')],
  ['Google Keep', L('takeout.google.com arşivi (.zip)')],
  ['Bear', L('Dışa aktarma ya da yedek (.bear2bk, TextBundle, Markdown)')],
  [L('Başka'), L('Markdown / HTML dosyaları ya da klasörü')],
];
const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export function initImporter(host: ImporterHost) {
  const api = window.api;
  const supported = 'importChoose' in api;
  let active = false;

  function open() {
    if (active) return;
    if (!host.vault()) return toast(L('Önce bir kasa aç.'));
    active = true;
    const opts: ImportOptions = { format: 'auto', trashed: false };
    let source = '';
    let busy = false;
    let cancelled = false;
    /** Yalnız son başlatılan önizlemenin sonucu gösterilir. */
    let run = 0;
    const body = h('div', { className: 'import-body' });
    const actions = h('div', { className: 'actions' });
    const label = h('div', { className: 'import-label' });
    const bar = h('progress', { className: 'import-bar', max: 1, value: 0 });
    const count = h('div', { className: 'import-count' });
    const offProgress = api.onImportProgress?.(({ done, total, label: what }) => {
      if (!busy || cancelled) return;
      bar.max = Math.max(total, 1);
      bar.value = done;
      label.textContent = what || L('Hazırlanıyor…');
      count.textContent = `${done} / ${total}`;
    });

    const finish = () => {
      active = false;
      offProgress?.();
    };
    const close = openModal(
      () => h('div', { className: 'modal import-dialog', role: 'dialog', ariaLabel: L('İçe aktar') }, h('h4', {}, L('İçe aktar')), body, actions),
      () => {
        cancelled = true;
        if (busy) {
          void api.importCancel!();
          toast(L('İçe aktarma iptal edildi; kasaya bir şey eklenmedi.'));
        }
        finish();
      },
    );
    // Uzun süren işi yanlışlıkla pencerenin dışına tıklamak iptal etmesin (Esc ve "İptal" eder).
    body.closest('.overlay')!.addEventListener('mousedown', (e) => e.target === e.currentTarget && busy && e.stopImmediatePropagation(), true);

    const button = (text: string, onclick: () => unknown, className = '') => h('button', { className, onclick: () => void onclick() }, text);
    const quit = () => (close(), finish());

    function choose(problem = '') {
      busy = false;
      const files = button(L('Dosya seç…'), () => pick('files'), 'go');
      body.replaceChildren(
        h('p', { className: 'import-intro' }, L('Notların yeni bir klasöre eklenir; kasandaki hiçbir dosya değişmez. Önce ne ekleneceği gösterilir.')),
        h('dl', { className: 'import-help' }, ...HELP.flatMap(([name, how]) => [h('dt', {}, name), h('dd', {}, how)])),
        ...(problem ? [h('div', { className: 'error', role: 'alert' }, problem)] : []),
      );
      actions.replaceChildren(button(L('Vazgeç'), quit), ...(!document.documentElement.classList.contains('mobile') ? [button(L('Klasör seç…'), () => pick('folder'))] : []), files);
      files.focus();
    }

    async function pick(kind: 'files' | 'folder') {
      try {
        const picked = await api.importChoose!(kind);
        if (!picked || !active) return;
        source = picked.name;
        opts.format = 'auto';
        await preview();
      } catch (err) {
        if (active) choose(message(err));
      }
    }

    function working(title: string) {
      busy = true;
      cancelled = false;
      label.textContent = L('Hazırlanıyor…');
      count.textContent = '';
      bar.removeAttribute('value');
      const stop = button(L('İptal'), async () => {
        cancelled = true;
        stop.disabled = true;
        label.textContent = L('İptal ediliyor…');
        await api.importCancel!();
      });
      body.replaceChildren(h('div', { className: 'import-source' }, title), bar, h('div', { className: 'import-status' }, label, count));
      actions.replaceChildren(stop);
      stop.focus();
    }

    async function preview() {
      const mine = ++run;
      working(L`${source} inceleniyor`);
      try {
        const res = await api.importPreview!(opts);
        if (mine === run && active) show(res);
      } catch (err) {
        if (mine !== run || !active) return;
        choose(cancelled ? '' : message(err));
      }
    }

    function issueList(issues: ImportResult['issues']) {
      if (!issues.length) return null;
      return h(
        'details',
        { className: 'import-issues' },
        h('summary', {}, L`${issues.reduce((n, i) => n + i.count, 0)} uyarı`),
        h('ul', {}, ...issues.map((i) => h('li', {}, `${i.label}: ${i.count}`, h('div', { className: 'import-items' }, i.items.join(' · '))))),
      );
    }

    function show(res: ImportResult) {
      busy = false;
      const format = h('select', { ariaLabel: L('Biçim') }, ...Object.entries(FORMATS).map(([value, f]) => h('option', { value }, (f as { label: string }).label + (value === res.format && opts.format === 'auto' ? ' ' + L('(algılandı)') : ''))));
      format.value = res.format;
      format.onchange = () => ((opts.format = format.value), void preview());
      const target = h('input', { value: res.target, spellcheck: false, ariaLabel: L('Hedef klasör') });
      const stat = (n: number, text: string) => h('div', { className: 'import-stat' }, h('b', {}, n.toLocaleString(locale())), text);
      const trash = res.issues.find((i) => i.kind === 'trashed');
      const trashed = h('input', { type: 'checkbox', checked: opts.trashed });
      trashed.onchange = () => ((opts.trashed = trashed.checked), void preview());
      const field = (name: string, control: HTMLElement) => h('label', { className: 'import-field' }, h('span', {}, name), control);
      const go = button(L('İçe aktar'), () => start(target.value, res), 'go');
      target.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), go.click());
      body.replaceChildren(
        h('div', { className: 'import-source' }, source),
        h('div', { className: 'import-stats' }, stat(res.notes, L('not@@sayı', res.notes)), stat(res.attachments, L('ek@@sayı', res.attachments) + `${res.attachments ? ` (${size(res.bytes)})` : ''}`), stat(res.tags, L('etiket@@sayı', res.tags))),
        field(L('Biçim'), format),
        field(L('Hedef klasör'), target),
        ...(trash || opts.trashed ? [h('label', { className: 'import-check' }, trashed, L('Çöp kutusundaki notları da al'))] : []),
        h('div', { className: 'import-samples' }, ...res.samples.map((s) => h('div', {}, s.replace(/\.md$/, ''))), res.notes > res.samples.length ? h('div', { className: 'import-more' }, L`…ve ${(res.notes - res.samples.length).toLocaleString(locale())} not daha`) : null),
        ...[issueList(res.issues)].filter((x) => x != null),
        h('p', { className: 'import-note' }, L('Klasör zaten varsa adına numara eklenir. Aktarılamayanlar klasördeki “İçe aktarma raporu” notuna yazılır.')),
      );
      actions.replaceChildren(button(L('Geri'), () => choose()), button(L('Vazgeç'), quit), go);
      go.focus();
    }

    async function start(target: string, res: ImportResult) {
      const mine = ++run;
      working(L`${source} içe aktarılıyor`);
      try {
        const done = await api.importRun!({ ...opts, format: res.format, target });
        if (!active) return;
        quit();
        await host.refresh();
        toast(L`${done.notes} not ve ${done.attachments} ek içe aktarıldı: ${done.target}`);
        if (done.report) await host.open(done.report);
      } catch (err) {
        if (mine !== run || !active) return;
        if (cancelled) toast(L('İçe aktarma iptal edildi; kasaya bir şey eklenmedi.'));
        choose(cancelled ? '' : message(err));
      }
    }

    choose();
  }

  return { commands: supported ? [{ id: 'import', label: L('İçe aktar… (Notion, Evernote, Joplin, Logseq, Keep, Bear, Markdown)'), run: open }] : [] };
}
