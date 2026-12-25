// "Web sitesi olarak dışa aktar": seçenek penceresi, klasör seçimi ve ilerleme. Sayfaların üretimi src/site/build.ts
// içindedir ve ilk kullanımda yüklenir (KaTeX yazı tipleri ve stil metinleri uygulamanın açılışını ağırlaştırmasın).
import { L } from '../shared/i18n.js';
import { dirname, noteName } from '../shared/links.js';
import { guessHome, publishFlag, selectNotes } from '../shared/site.js';
import type { SiteOptions } from './site/build';
import './styles/site-dialog.css';
import type { Snapshot, TreeNode, VaultInfo } from './types';
import { debounce, h, openModal, toast } from './ui';

export interface SiteHost {
  vault(): VaultInfo | null;
  snapshot(): Snapshot;
  resolve(target: string, from: string): string | null;
  /** Editördeki kaydedilmemiş değişiklikleri diske yazar. */
  save(): Promise<unknown>;
}

type ScopeKind = 'all' | 'folder' | 'query' | 'flag';
interface Choices extends SiteOptions {
  scope: ScopeKind;
  folder: string;
  query: string;
}

const DEFAULTS: Choices = { scope: 'all', folder: '', query: '', home: null, title: '', theme: 'system', graph: true, backlinks: true, search: true };
const GLOBE =
  '<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/></svg>';
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function initSite(host: SiteHost) {
  const api = window.api;
  let busy = false;

  const key = () => 'site:' + (host.vault()?.root ?? '');
  function load(): Choices {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(key()) ?? '{}') };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function folders(): string[] {
    const out: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.type !== 'dir') continue;
        out.push(n.path);
        walk(n.children ?? []);
      }
    };
    walk(host.snapshot().tree);
    return out;
  }

  /** Seçenekleri sorar; vazgeçilirse null. Dönen `notes`: dışa aktarılacak not yolları. */
  async function ask(): Promise<{ choices: Choices; notes: string[] } | null> {
    const vault = host.vault()!;
    const choices = load();
    if (!choices.title) choices.title = vault.name;
    // publish / yayınla değerleri indeksten tek çağrıyla gelir.
    const rows = await api.tableRows('', false);
    const sealed = new Set(host.snapshot().notes.flatMap((n) => (n.encrypted ? [n.path] : []))); // Şifreli notlar siteye girmez.
    const flags = rows.filter((r) => !sealed.has(r.path)).map((r) => ({ path: r.path, publish: publishFlag(r.props) as boolean | null }));
    let matches: string[] = [];
    let notes: string[] = [];
    const dirs = folders();
    if (choices.scope === 'folder' && !dirs.includes(choices.folder)) choices.folder = dirs[0] ?? '';

    return new Promise((resolve) => {
      openModal(
        (close) => {
          const count = h('div', { className: 'site-count' });
          const home = h('select', { className: 'site-home' });
          const go = h('button', { className: 'go' }, L('Klasör seç ve dışa aktar…'));

          const update = () => {
            notes = selectNotes(flags, { kind: choices.scope, folder: choices.folder, matches }) as string[];
            const hidden = flags.filter((f) => f.publish === false).length;
            count.textContent = L`${notes.length} not dışa aktarılacak` + (hidden ? ' · ' + L`${hidden} not “publish: false” ile gizli` : '');
            go.disabled = !notes.length;
            const wanted = choices.home && notes.includes(choices.home) ? choices.home : choices.home === '' ? '' : ((guessHome(notes) as string | null) ?? '');
            home.replaceChildren(
              h('option', { value: '' }, L('(Not listesi)')),
              ...[...notes].sort((a, b) => a.localeCompare(b, 'tr')).map((p) => h('option', { value: p }, dirname(p) ? `${noteName(p)} — ${dirname(p)}` : noteName(p))),
            );
            home.value = wanted;
          };
          const runQuery = debounce(async () => {
            const q = choices.query.trim();
            try {
              matches = q ? (await api.search(q)).map((r) => r.path) : [];
            } catch {
              matches = [];
            }
            update();
          }, 200);

          const folder = h('select', { className: 'site-folder' }, ...dirs.map((d) => h('option', { value: d }, d)));
          folder.value = choices.folder;
          folder.onchange = () => ((choices.folder = folder.value), update());
          const query = h('input', { className: 'site-query', type: 'search', placeholder: L('tag:yayın path:Blog "tam ifade"'), spellcheck: false, value: choices.query });
          query.oninput = () => ((choices.query = query.value), runQuery());
          const sync = () => {
            folder.disabled = choices.scope !== 'folder';
            query.disabled = choices.scope !== 'query';
          };
          const scope = (kind: ScopeKind, label: string, extra?: HTMLElement) => {
            const radio = h('input', { type: 'radio', name: 'site-scope', value: kind, checked: choices.scope === kind });
            radio.onchange = () => {
              choices.scope = kind;
              sync();
              if (kind === 'query') runQuery();
              update();
            };
            return h('div', { className: 'site-scope-row' }, h('label', {}, radio, label), extra);
          };

          const title = h('input', { className: 'site-title', value: choices.title, spellcheck: false });
          title.oninput = () => (choices.title = title.value);
          const theme = h(
            'select',
            { className: 'site-theme' },
            h('option', { value: 'system' }, L('Ziyaretçinin sistemine uy')),
            h('option', { value: 'light' }, L('Açık@@tema')),
            h('option', { value: 'dark' }, L('Koyu@@tema')),
          );
          theme.value = choices.theme;
          theme.onchange = () => (choices.theme = theme.value as Choices['theme']);
          home.onchange = () => (choices.home = home.value);
          const check = (name: 'graph' | 'backlinks' | 'search', label: string) => {
            const box = h('input', { type: 'checkbox', checked: choices[name] });
            box.onchange = () => (choices[name] = box.checked);
            return h('label', { dataset: { option: name } }, box, label);
          };
          const field = (label: string, control: HTMLElement) => h('label', { className: 'site-field' }, h('span', {}, label), control);

          go.onclick = () => {
            choices.title = choices.title.trim() || vault.name;
            choices.home = home.value;
            localStorage.setItem(key(), JSON.stringify(choices));
            close();
            resolve({ choices: { ...choices, home: home.value || null }, notes });
          };
          const cancel = h('button', {}, L('Vazgeç'));
          cancel.onclick = () => {
            close();
            resolve(null);
          };
          sync();
          update();
          if (choices.scope === 'query') runQuery();
          queueMicrotask(() => go.focus());
          return h(
            'div',
            { className: 'modal site-dialog' },
            h('h4', {}, L('Web sitesi olarak dışa aktar')),
            h('div', { className: 'site-section' }, L('Kapsam')),
            scope('all', L('Bütün kasa')),
            scope('folder', L('Bir klasör'), folder),
            scope('query', L('Aramaya uyan notlar'), query),
            scope('flag', L('Yalnız “publish: true” (ya da “yayınla: true”) özelliği olan notlar')),
            count,
            h('div', { className: 'site-section' }, L('Site')),
            field(L('Başlık@@site'), title),
            field(L('Ana sayfa'), home),
            field(L('Tema'), theme),
            h('div', { className: 'site-options' }, check('graph', L('Graf sayfası')), check('backlinks', L('Geri bağlantılar')), check('search', L('Arama'))),
            h('div', { className: 'site-note' }, L('Site, sunucu gerektirmeyen HTML dosyalarından oluşur; klasörü tarayıcıda açabilir ya da herhangi bir durağan barındırmaya yükleyebilirsin.')),
            h('div', { className: 'actions' }, cancel, go),
          );
        },
        () => resolve(null),
      );
    });
  }

  /** İlerleme penceresi. */
  function progressModal() {
    let cancelled = false;
    const label = h('div', { className: 'site-progress-label' }, L('Hazırlanıyor…'));
    const bar = h('progress', { className: 'site-progress-bar', max: 1, value: 0 });
    const text = h('div', { className: 'site-progress-text' });
    const cancel = h('button', { className: 'site-cancel' }, L('İptal'));
    const stop = () => {
      cancelled = true;
      cancel.disabled = true;
      label.textContent = L('İptal ediliyor…');
    };
    cancel.onclick = stop;
    const close = openModal(
      () => h('div', { className: 'modal site-progress' }, h('h4', {}, L('Web sitesi oluşturuluyor')), label, bar, text, h('div', { className: 'actions' }, cancel)),
      stop,
    );
    return {
      close,
      cancelled: () => cancelled,
      set(done: number, total: number, what: string) {
        if (cancelled) return;
        label.textContent = what;
        bar.max = Math.max(total, 1);
        bar.value = done;
        text.textContent = `${done} / ${total}`;
      },
    };
  }

  function doneToast(text: string) {
    const el = h('div', { className: 'toast toast-action site-done' }, h('span', {}, text));
    const act = (what: 'folder' | 'browser', label: string) =>
      h(
        'button',
        {
          dataset: { act: what },
          onclick: async () => {
            const problem = await api.siteOpen(what);
            if (problem) toast(L`Açılamadı: ${problem}`, 'error');
          },
        },
        label,
      );
    el.append(act('folder', L('Klasörü aç')), act('browser', L('Tarayıcıda aç')), h('button', { className: 'site-done-close', title: L('Kapat'), onclick: () => el.remove() }, '×'));
    document.getElementById('toasts')!.append(el);
    setTimeout(() => el.remove(), 20000);
  }

  async function open() {
    if (busy) return;
    if (!host.vault()) return toast(L('Önce bir kasa aç.'));
    busy = true;
    try {
      for (;;) {
        const answer = await ask();
        if (!answer) return;
        await host.save();
        const picked = await api.siteChooseFolder();
        if (!picked) return;
        if (picked.state === 'blocked' || picked.state === 'vault') {
          toast(
            picked.state === 'vault'
              ? L('Site kasanın içine yazılamaz; kasanın dışında bir klasör seç.')
              : L('Bu klasör boş değil ve Onedaisy Note ile oluşturulmuş bir site içermiyor. Boş bir klasör seç.'),
            'error',
          );
          continue; // Seçenekler korunarak pencere yeniden açılır.
        }
        await run(answer.choices, answer.notes, picked.dir);
        return;
      }
    } catch (err) {
      toast(L`Site oluşturulamadı: ${message(err)}`, 'error');
    } finally {
      busy = false;
    }
  }

  async function run(choices: Choices, notes: string[], dir: string) {
    const progress = progressModal();
    let begun = false;
    try {
      const { buildSite } = await import('./site/build');
      const snap = host.snapshot();
      const tags = new Map(snap.notes.map((n) => [n.path, n.tags]));
      await api.siteBegin(dir, { title: choices.title });
      begun = true;
      const result = await buildSite(choices, {
        notes,
        files: snap.files,
        tagsOf: (path) => tags.get(path) ?? [],
        resolve: host.resolve,
        read: (path) => api.readNote(path),
        tableRows: (query, counts) => api.tableRows(query, counts),
        write: (rel, data) => api.siteWrite(rel, data),
        copy: (from, rel) => api.siteCopy(from, rel),
        progress: progress.set,
        cancelled: progress.cancelled,
      });
      const done = await api.siteFinish({ complete: true });
      progress.close();
      if (result.warnings.length) {
        // i18n-ignore
        console.warn('Site dışa aktarma uyarıları:\n' + result.warnings.join('\n'));
        toast(L`${result.warnings.length} dosyada sorun çıktı (ilk: ${result.warnings[0]})`, 'error');
      }
      doneToast(L`Site oluşturuldu: ${result.pages} not, ${done.files} dosya`);
    } catch (err) {
      progress.close();
      if (begun) await api.siteFinish({ complete: false }).catch(() => {});
      if ((err as Error)?.name === 'SiteCancelled' || progress.cancelled()) toast(L('Dışa aktarma iptal edildi; yazılan dosyalar bir sonraki dışa aktarmada temizlenir.'));
      else throw err;
    }
  }

  // Sol alttaki düğme (eklenti ve ayar düğmelerinin yanında).
  const anchor = document.getElementById('plugins-btn');
  if (anchor && !document.getElementById('site-btn')) {
    const btn = h('button', { id: 'site-btn', className: 'icon-btn', title: L('Web sitesi olarak dışa aktar') });
    btn.innerHTML = GLOBE;
    btn.onclick = () => void open();
    anchor.before(btn);
  }

  return {
    open,
    commands: [{ id: 'export-site', label: L('Web sitesi olarak dışa aktar…'), run: () => open() }],
  };
}
