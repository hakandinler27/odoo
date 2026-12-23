// "Web sayfasını kaydet…": adres → önizleme → not. Sayfayı ana süreç indirir ve ayıklar (electron/clipper.js).
// defter://clip bağlantıları da yalnız bu pencereyi doldurur: kullanıcı düğmeye basmadan ne indirilir ne yazılır.
import { clipNote, freeNotePath, localizeImages, plainToMarkdown } from '../shared/clip/request.js';
import { checkWebUrl, completeUrl } from '../shared/netaddr.js';
import { L } from './i18n';
import { prefs } from './settings';
import './styles/clipper.css';
import type { ClipPage, Snapshot, VaultInfo } from './types';
import { h, openModal, toast } from './ui';

export interface ClipperHost {
  vault(): VaultInfo | null;
  snapshot(): Snapshot;
  refresh(): Promise<void>;
  open(path: string): Promise<unknown>;
  /** Markdown -> HTML (ham HTML kapalı). */
  render(markdown: string): string;
  /** Yalnız ana pencere defter:// isteklerini karşılar. */
  primary: boolean;
}
interface Request {
  url: string;
  title: string;
  text: string;
}

const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': ((?:Fetch)?Error: )?/, '');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function initClipper(host: ClipperHost) {
  const api = window.api;
  const supported = 'clipFetch' in api;
  let active = false;
  const remembered = () => {
    try {
      return { folder: 'Web', images: true, ...JSON.parse(localStorage.getItem('clip:' + host.vault()?.root) ?? '{}') } as { folder: string; images: boolean };
    } catch {
      return { folder: 'Web', images: true };
    }
  };

  /** Panodaki metin tek başına bir web adresiyse onu verir. */
  async function clipboardUrl(): Promise<string> {
    const text = (await navigator.clipboard.readText().catch(() => '')).trim();
    return /^https?:\/\/\S+$/i.test(text) && 'url' in checkWebUrl(text) ? text : '';
  }

  /** İşlenmiş önizleme. Uzak görseller indirilmez (onaydan önce ağa çıkılmaz): yerlerine açıklamalı kutu konur. */
  function rendered(markdown: string): HTMLElement {
    const doc = new DOMParser().parseFromString(host.render(markdown), 'text/html'); // etkisiz belge: hiçbir kaynak yüklenmez
    for (const img of doc.querySelectorAll('img')) img.replaceWith(h('span', { className: 'clip-image' }, img.alt ? L`Görsel: ${img.alt}` : L('Görsel')));
    const el = h('div', { className: 'clip-preview markdown', tabIndex: 0 });
    el.append(...doc.body.childNodes);
    // Önizlemedeki bağlantılar ve kutular çalışmaz.
    el.addEventListener('click', (e) => (e.preventDefault(), e.stopPropagation()), true);
    return el;
  }

  async function open(request: Request | null = null) {
    if (active) return toast(L('Web sayfası kaydetme penceresi zaten açık.'));
    if (!host.vault()) return toast(L('Önce bir kasa aç.'));
    active = true;
    let alive = true;
    let busy = false;
    const body = h('div', { className: 'clip-body' });
    const actions = h('div', { className: 'actions' });
    const error = h('div', { className: 'error', role: 'alert' });
    const finish = () => {
      active = alive = false;
      offProgress?.();
      if (busy) void api.clipCancel!();
    };
    const offProgress = api.onClipProgress?.(({ done, total }) => busy && (error.textContent = '', (status.textContent = L`Görseller indiriliyor: ${done} / ${total}`)));
    const status = h('div', { className: 'clip-status', role: 'status' });
    const close = openModal(() => h('div', { className: 'modal clip-dialog', role: 'dialog', ariaLabel: L('Web sayfasını kaydet') }, h('h4', {}, L('Web sayfasını kaydet')), body, error, status, actions), finish);
    const quit = () => (close(), finish());
    const button = (text: string, onclick: () => unknown, className = '') => h('button', { className, onclick: () => void onclick() }, text);
    const field = (name: string, control: HTMLElement) => h('label', { className: 'clip-field' }, h('span', {}, name), control);

    function askUrl(initial: string, problem = '') {
      busy = false;
      status.textContent = '';
      error.textContent = problem;
      const url = h('input', { className: 'clip-url', value: initial, placeholder: 'https://…', spellcheck: false, ariaLabel: L('Sayfa adresi') });
      const go = button(L('Sayfayı getir'), () => fetchPage(url.value), 'go');
      url.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), go.click());
      body.replaceChildren(
        ...(request ? [h('p', { className: 'clip-note' }, L('Bu istek tarayıcıdan geldi. Sen onaylamadan sayfa indirilmez ve hiçbir şey kaydedilmez.'))] : []),
        field(L('Adres'), url),
        ...(request?.title ? [h('div', { className: 'clip-request' }, h('b', {}, request.title))] : []),
        ...(request?.text ? [h('div', { className: 'clip-request clip-text' }, request.text)] : []),
        ...(request ? [] : [h('p', { className: 'clip-note' }, L('Sayfadaki asıl yazı ayıklanıp Markdown nota çevrilir; kaydetmeden önce önizlersin. Oturum açmayı gerektiren sayfalar alınamaz.'))]),
      );
      actions.replaceChildren(
        button(L('Vazgeç'), quit, 'cancel'),
        ...(request?.text
          ? [button(L('Yalnız seçili metni kullan'), () => {
              const checked = checkWebUrl(url.value);
              if (!('url' in checked)) return void (error.textContent = checked.error);
              review({ url: checked.url.href, title: request.title || checked.url.hostname, author: '', date: '', site: checked.url.hostname.replace(/^www\./, ''), description: '', markdown: plainToMarkdown(request.text), images: [], partial: false });
            })]
          : []),
        go,
      );
      queueMicrotask(() => (url.focus(), url.select()));
      return url;
    }

    async function fetchPage(address: string) {
      const checked = checkWebUrl(completeUrl(address));
      if (!('url' in checked)) return void (error.textContent = checked.error);
      busy = true;
      error.textContent = '';
      status.textContent = L`${checked.url.hostname} açılıyor…`;
      for (const b of actions.querySelectorAll('button')) b.disabled = !b.classList.contains('cancel');
      try {
        const page = await api.clipFetch!(checked.url.href);
        if (alive) review(page);
      } catch (err) {
        if (alive) askUrl(checked.url.href, message(err));
      }
    }

    function review(page: ClipPage) {
      busy = false;
      status.textContent = '';
      error.textContent = '';
      const last = remembered();
      const title = h('input', { value: page.title, spellcheck: false, ariaLabel: L('Başlık') });
      const folder = h('input', { value: last.folder, spellcheck: false, ariaLabel: L('Klasör') });
      const tags = h('input', { placeholder: L('virgülle ayır'), spellcheck: false, ariaLabel: L('Etiketler') });
      const images = h('input', { type: 'checkbox', checked: last.images });
      const source = h('textarea', { className: 'clip-source', value: page.markdown, spellcheck: false, hidden: true, ariaLabel: 'Markdown' });
      let view = rendered(page.markdown);
      const toggle = button(L('Markdown’ı düzenle'), () => {
        source.hidden = !source.hidden;
        view.hidden = !source.hidden;
        if (source.hidden) {
          const next = rendered(source.value);
          view.replaceWith(next);
          view = next;
        } else source.focus();
        toggle.textContent = source.hidden ? L('Markdown’ı düzenle') : L('Önizlemeyi göster');
      }, 'clip-toggle');
      const meta = [page.site, page.author, page.date].filter(Boolean).join(' · ');
      const save = button(L('Kaydet'), () => store(), 'go');
      body.replaceChildren(
        h('div', { className: 'clip-meta', title: page.url }, meta ? `${meta} — ${page.url}` : page.url),
        field(L('Başlık'), title),
        field(L('Klasör'), folder),
        field(L('Etiketler'), tags),
        h('div', { className: 'clip-row' }, page.images.length ? h('label', { className: 'clip-check' }, images, L`${page.images.length} görseli de indir (${prefs().attachmentDir})`) : h('span', {}), toggle),
        ...(page.partial ? [h('p', { className: 'clip-note' }, L('Asıl yazı ayırt edilemedi; sayfanın tamamı alındı.'))] : []),
        view,
        source,
      );
      actions.replaceChildren(button(L('Geri'), () => askUrl(page.url)), button(L('Vazgeç'), quit, 'cancel'), save);
      queueMicrotask(() => save.focus());

      async function store() {
        if (busy) return;
        busy = true;
        const controls = [...actions.querySelectorAll('button')].slice(0, 1).concat(save, toggle);
        for (const b of controls) b.disabled = true;
        error.textContent = '';
        status.textContent = L('Kaydediliyor…');
        try {
          let markdown = source.value;
          let failed = 0;
          if (images.checked && page.images.length) {
            const res = await api.clipImages!(page.images.filter((u) => markdown.includes(u)), prefs().attachmentDir);
            if (!alive) {
              // Pencere kapatıldı: az önce indirilen görseller sahipsiz kalmasın (çöp kutusuna gider).
              for (const [, path] of res.saved) await api.remove(path).catch(() => {});
              return toast(L('Kaydetme iptal edildi; not oluşturulmadı.'));
            }
            markdown = localizeImages(markdown, new Map(res.saved));
            failed = res.failed;
          }
          const note = clipNote({ ...page, title: title.value.trim() || page.title, tags: tags.value.split(/[,\s]+/), saved: today(), markdown });
          const path = await create(folder.value, title.value.trim() || page.title, note);
          localStorage.setItem('clip:' + host.vault()?.root, JSON.stringify({ folder: folder.value.trim() || 'Web', images: images.checked }));
          busy = false;
          quit();
          await host.refresh();
          await host.open(path);
          if (failed) toast(L`${failed} görsel indirilemedi; notta web adresleriyle kaldılar.`);
        } catch (err) {
          busy = false;
          if (!alive) return toast(message(err), 'error');
          for (const b of controls) b.disabled = false;
          status.textContent = '';
          error.textContent = message(err);
        }
      }
    }

    /** Var olan bir nota dokunmadan yeni not oluşturur. */
    async function create(dir: string, title: string, note: string): Promise<string> {
      const tried = new Set<string>();
      const lower = (p: string) => p.toLocaleLowerCase('tr');
      const snap = await api.snapshot();
      const have = new Set(snap.notes.map((n) => lower(n.path)));
      for (;;) {
        const path = freeNotePath(dir.trim() || 'Web', title, (p: string) => have.has(lower(p)) || tried.has(p));
        await api.createNote(path, note);
        // createNote var olan dosyayı değiştirmez; bu arada aynı adla oluşmuşsa başka ad denenir.
        if ((await api.readNote(path)) === note) return path;
        tried.add(path);
      }
    }

    const url = askUrl(request?.url ?? '');
    if (!request) {
      const found = await clipboardUrl();
      if (found && !url.value && url.isConnected) (url.value = found), url.select();
    }
  }

  /** Bekleyen defter://clip isteği varsa pencereyi açar. Kasa henüz açık değilse istek bekletilir. */
  async function check() {
    if (!supported || !host.primary || !host.vault()) return;
    if (active) {
      await api.clipTake!().catch(() => null); // açık pencere kapanınca kendiliğinden belirmesin
      return toast(L('Tarayıcıdan yeni bir kaydetme isteği geldi; önce açık pencereyi bitir, sonra yeniden dene.'));
    }
    const request = await api.clipTake!().catch(() => null);
    if (!request) return;
    await open(request);
  }
  if (supported && host.primary) api.onClipRequest?.(() => void check());

  return { check, commands: supported ? [{ id: 'clip', label: L('Web sayfasını kaydet…'), run: () => open() }] : [] };
}
