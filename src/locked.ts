// Parola korumalı notlar: kilit ekranı, şifreli notun editörü, otomatik kilit ve şifreleme pencereleri.
//
// Şifreli not olağan not yolundan (Pane.path, editör, noteCache, eklenti olayları, geçmiş, dışa aktarma)
// bilerek geçmez: canvas gibi bölmenin üstünde ayrı bir görünümdür. Böylece düz metin yalnız bu dosyadaki
// `sessions` içinde ve ekrandaki editörde bulunur; diske yalnız shared/crypt.js'in ürettiği metin yazılır.
// Parola saklanmaz: bellekte, içeriği geri okunamayan bir anahtar nesnesi (CryptoKey) tutulur.
import type { EditorState } from '@codemirror/state';
import { decryptNote, encryptNote, freshKey, isEncrypted, parsePayload, passwordKey } from '../shared/crypt.js';
import { fold, findBlock, noteName, parseHeadings } from '../shared/links.js';
import { createEditor, type EditorHost } from './editor';
import { L } from './i18n';
import { icon } from './icons';
import { prefs } from './settings';
import './styles/locked.css';
import { confirmDialog, contextMenu, h, openModal, toast } from './ui';

const api = window.api;
const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Her kayıt yeniden şifreleme olduğundan olağan notlardan seyrek kaydedilir. */
const SAVE_DELAY = 1200;
const MIN_PASSWORD = 8;

/** Parolası girilmiş (açık) bir not. Aynı not birkaç bölmede açıksa hepsi bunu paylaşır. */
interface Session {
  path: string;
  key: CryptoKey;
  text: string;
  /** Diskte en son görülen (yazılan ya da okunan) şifreli içerik. */
  base: string;
  dirty: boolean;
  /** Süren kayıt sayısı. */
  busy: number;
  error: string | null;
  saving: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  /** Sonraki kayıt için önceden türetilen tek kullanımlık anahtar. */
  ready: ReturnType<typeof freshKey> | null;
  /** Sekme değiştirip dönünce geri alma geçmişi ve imleç korunsun (yalnız bellekte). */
  state: EditorState | null;
  scroll: number;
  /** Sekmesi kapanmış ama kaydedilemediği için tutulan not kullanıcıya bildirildi. */
  told?: boolean;
}

export interface LockedHost {
  /** Not bir bölmede şifresiz olarak açıksa oradaki metin. */
  liveText(path: string): string | null;
  /** Bütün bölmeleri kaydeder. */
  save(): Promise<void>;
  /** Not şifresiz ↔ şifreli oldu: önbellekler ve saklı editör durumları bırakılır, gösteren bölmeler yeniden çizilir. */
  converted(path: string): Promise<void>;
  /** Kayıt durumu değişti. */
  onState(): void;
  exists(path: string): boolean;
  refresh(): Promise<unknown>;
  open(path: string): Promise<unknown>;
  askName(): Promise<string | null>;
  /** Şifreli dosyanın eski sürümleri penceresi. */
  history(path: string): void;
}

/** Bölmenin editör bağlantıları (main.ts: hostFor); eklenti kodu çalıştıran kısımları orada kapatılır. */
export type LockedEditorHost = Omit<EditorHost, 'onChange'>;

export function createLocked(host: LockedHost) {
  const sessions = new Map<string, Session>();
  type View = ReturnType<typeof view>;
  const views = new Set<View>();
  const showing = (path: string) => [...views].filter((v) => v.path() === path);

  // ---------- Kaydetme ----------

  function schedule(s: Session) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => void save(s), Math.max(SAVE_DELAY, prefs().autosaveDelay));
  }

  function save(s: Session): Promise<void> {
    clearTimeout(s.timer);
    if (!s.dirty) return s.saving;
    s.dirty = false;
    s.busy++;
    const text = s.text;
    s.saving = s.saving
      .then(async () => {
        const ready = s.ready;
        s.ready = null;
        const content = await encryptNote(text, s.key, (await ready?.catch(() => undefined)) ?? undefined);
        // Dosya bu arada başka bir yerde (pencere, eşitleme) değiştiyse körlemesine üzerine yazılmaz.
        const disk = await api.readNote(s.path).catch(() => null);
        if (disk != null && disk !== s.base) {
          if (!isEncrypted(disk)) throw new Error(L('Notun şifresi başka bir yerde kaldırılmış; üzerine yazılmadı. Metnini kopyalayıp notu yeniden aç.'));
          await decryptNote(disk, s.key).catch(() => {
            throw new Error(L('Not başka bir yerde farklı bir parolayla kaydedilmiş; üzerine yazılmadı. Metnini kopyalayıp notu yeniden aç.'));
          });
          await api.snapshotNote(s.path, disk); // Öteki (şifreli) sürüm dosya kurtarmada kalsın.
        }
        await api.writeNote(s.path, content);
        s.base = content;
        s.error = null;
      })
      .catch((err) => {
        s.dirty = true;
        s.error = message(err);
      })
      .finally(() => {
        s.busy--;
        s.ready ??= freshKey(s.key);
        host.onState();
      });
    return s.saving;
  }

  // ---------- Kilitleme ----------

  /** Kaydeder ve kilitler. Kayıt başarısızsa kilitlemez: şifresiz metnin tek kopyası buradadır. */
  async function lock(s: Session): Promise<boolean> {
    for (let i = 0; i < 3 && (s.dirty || s.busy); i++) await save(s);
    if (s.dirty) return false;
    if (sessions.get(s.path) !== s) return true;
    drop(s);
    for (const v of showing(s.path)) v.redraw();
    host.onState();
    return true;
  }
  function drop(s: Session) {
    clearTimeout(s.timer);
    if (sessions.get(s.path) === s) sessions.delete(s.path);
    s.text = '';
    s.state = null;
    s.dirty = false;
  }
  let warned = false;
  async function lockAll(): Promise<boolean> {
    const results = await Promise.all([...sessions.values()].map(lock));
    const ok = results.every(Boolean);
    if (!ok && !warned) toast(L('Kaydedilemeyen şifreli not kilitlenmedi; değişikliklerin kaybolmasın diye açık tutuluyor.'), 'error');
    warned = !ok;
    return ok;
  }

  // Boşta kalınca kilitleme. Uyku sonrasında zamanlayıcı geç çalışır; bu yüzden geçen gerçek süreye bakılır.
  let lastActive = Date.now();
  const checkIdle = () => {
    if (sessions.size && Date.now() - lastActive >= prefs().lockMinutes * 60_000) void lockAll();
  };
  for (const type of ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(type, () => (checkIdle(), (lastActive = Date.now())), { capture: true, passive: true });
  }
  setInterval(checkIdle, 5000);
  window.addEventListener('focus', checkIdle);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const s of sessions.values()) void save(s); // Telefonda uygulama her an kapatılabilir.
    else checkIdle();
  });

  // ---------- Görünüm ----------

  function view(stage: HTMLElement, editorHost: LockedEditorHost) {
    // `side-editor`: telefondaki biçim çubuğu not editörlerini bu sınıftan tanır.
    const editorEl = h('div', { className: 'editor side-editor' });
    const bar = h('div', { className: 'locked-bar' });
    const body = h('div', { className: 'locked-body' });
    const el = h('div', { className: 'locked-view', hidden: true }, bar, body);
    stage.append(el);
    let path: string | null = null;
    let editor: ReturnType<typeof createEditor> | null = null;
    let session: Session | null = null;
    let source = false;

    function closeEditor() {
      if (editor && session && sessions.get(session.path) === session) {
        session.state = editor.state();
        session.scroll = editor.scrollTop();
      }
      editor?.destroy();
      editor = null;
      session = null;
      editorEl.replaceChildren();
    }

    function drawEditor(s: Session) {
      session = s;
      const button = (label: string, title: string, run: (e: MouseEvent) => void) => h('button', { type: 'button', title, onclick: run }, label);
      const mode = button(source ? L('Canlı') : L('Kaynak'), L('Canlı önizleme ile ham Markdown arasında geçiş'), () => {
        source = !source;
        editor?.setLive(!source);
        mode.textContent = source ? L('Canlı') : L('Kaynak');
      });
      const badge = h('span', { className: 'locked-badge' }, L('Şifreli not'));
      badge.prepend(icon('lock', 13));
      bar.replaceChildren(
        badge,
        h('span', { className: 'grow' }),
        mode,
        button(L('Diğer…'), L('Parola ve şifre işlemleri'), (e) =>
          contextMenu(e, [
            { label: L('Parolayı değiştir…'), run: () => void changePassword(s.path) },
            { label: L('Eski (şifreli) sürümler…'), run: () => host.history(s.path) },
            null,
            { label: L('Şifreyi kaldır…'), danger: true, run: () => void removePassword(s.path) },
          ]),
        ),
        button(L('Kilitle'), L('Kaydet ve kilitle'), () => void lock(s).then((ok) => !ok && toast(L`Kilitlenmedi: ${s.error}`, 'error'))),
      );
      bar.hidden = false;
      body.replaceChildren(editorEl);
      editor = createEditor(
        editorEl,
        {
          ...editorHost,
          onChange() {
            if (!editor || sessions.get(s.path) !== s) return;
            s.text = editor.text();
            s.dirty = true;
            s.error = null;
            for (const v of showing(s.path)) if (v !== self) v.sync(s.text);
            schedule(s);
            host.onState();
          },
        },
        { private: true },
      );
      editor.configure({ lineNumbers: prefs().lineNumbers });
      editor.setLive(!source);
      if (s.state && s.state.doc.toString() === s.text) editor.adopt(s.state, s.scroll);
      else editor.load(s.text);
    }

    function drawLock(raw: string) {
      bar.hidden = true;
      bar.replaceChildren();
      const shown = path!;
      let damaged = '';
      try {
        parsePayload(raw);
      } catch (err) {
        damaged = message(err);
      }
      const versions = h('button', { type: 'button', className: 'subtle', onclick: () => host.history(shown) }, L('Eski sürümler…'));
      const head = [icon('lock', 34), h('h2', {}, noteName(shown))];
      if (damaged) {
        body.replaceChildren(h('div', { className: 'locked-screen' }, ...head, h('div', { className: 'error' }, damaged), versions));
        return;
      }
      const input = h('input', { type: 'password', placeholder: L('Parola'), autocomplete: 'off', ariaLabel: L('Not parolası') });
      const error = h('div', { className: 'error' });
      error.setAttribute('role', 'alert');
      const go = h('button', { type: 'submit', className: 'primary' }, L('Aç@@kilit'));
      const form = h(
        'form',
        { className: 'locked-screen' },
        ...head,
        h('p', {}, L('Bu not parola korumalı.')),
        input,
        error,
        go,
        h('p', { className: 'hint' }, L('Parola hiçbir yerde saklanmaz ve unutulursa kurtarılamaz.')),
        versions,
      );
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!input.value || go.disabled) return;
        go.disabled = true;
        go.textContent = L('Açılıyor…');
        error.textContent = '';
        try {
          const key = await passwordKey(input.value);
          const base = await api.readNote(shown);
          if (!isEncrypted(base)) return void (await host.converted(shown));
          const text = await decryptNote(base, key);
          input.value = '';
          if (!sessions.has(shown) && showing(shown).length) add(shown, key, text, base);
          for (const v of showing(shown)) v.redraw();
          if (path === shown) editor?.focus();
        } catch (err) {
          error.textContent = message(err);
          input.select();
        } finally {
          go.disabled = false;
          go.textContent = L('Aç@@kilit');
        }
      };
      body.replaceChildren(form);
    }

    const self = {
      el,
      path: () => path,
      unlocked: () => !!session,
      /** Şifreli notu gösterir (raw: dosyanın içeriği); null kapatır. */
      async show(next: string | null, raw = '') {
        if (next && next === path && session && sessions.get(next) === session) return;
        closeEditor();
        path = next;
        el.hidden = !next;
        body.replaceChildren();
        if (!next) return;
        const s = sessions.get(next);
        if (s) drawEditor(s);
        else drawLock(raw);
      },
      redraw() {
        const shown = path;
        if (!shown) return;
        const s = sessions.get(shown);
        if (s && s === session) return;
        closeEditor();
        if (s) return drawEditor(s);
        body.replaceChildren();
        bar.hidden = true;
        void api.readNote(shown).then(
          (raw) => path === shown && !session && drawLock(raw),
          () => {},
        );
      },
      /** Aynı not öteki bölmede değişti. */
      sync: (text: string) => editor?.sync(text),
      /** Not diskte değişti (kaydedilmemiş düzenleme yokken). */
      replace: (text: string) => editor?.replace(text),
      dirty: () => !!session && (session.dirty || !!session.busy),
      error: () => session?.error ?? null,
      save: () => (session ? save(session) : Promise.resolve()),
      focus() {
        if (editor) editor.focus();
        else body.querySelector('input')?.focus();
      },
      configure: () => editor?.configure({ lineNumbers: prefs().lineNumbers }),
      refreshLinks: () => editor?.refreshLinks(),
      /** Notun kendi içindeki bağlantı: `[[#Başlık]]`, `[[#^blok]]`. */
      goto(heading: string) {
        if (!session) return;
        const line = heading.startsWith('^')
          ? findBlock(session.text, heading.slice(1))?.from
          : parseHeadings(session.text).find((x) => fold(x.text) === fold(heading))?.line;
        if (line != null) (editor?.gotoLine(line), editor?.focus());
      },
      destroy() {
        closeEditor();
        path = null;
        views.delete(self);
        el.remove();
      },
    };
    views.add(self);
    return self;
  }

  function add(path: string, key: CryptoKey, text: string, base: string): Session {
    const s: Session = { path, key, text, base, dirty: false, busy: 0, error: null, saving: Promise.resolve(), ready: freshKey(key), state: null, scroll: 0 };
    sessions.set(path, s);
    lastActive = Date.now();
    return s;
  }

  // ---------- Şifreleme pencereleri ----------

  /** Yeni parola sorar; vazgeçilirse null. */
  function askPassword(opts: { title: string; button: string; versions: number; existing: boolean }): Promise<{ key: CryptoKey; forget: boolean } | null> {
    return new Promise((resolve) => {
      openModal(
        (close) => {
          const field = (label: string) => h('input', { type: 'password', placeholder: label, autocomplete: 'off', ariaLabel: label });
          const first = field(L`Parola (en az ${MIN_PASSWORD} karakter)`);
          const second = field(L('Parola (yeniden)'));
          const reveal = h('input', { type: 'checkbox' });
          reveal.onchange = () => (first.type = second.type = reveal.checked ? 'text' : 'password');
          const forget = h('input', { type: 'checkbox', checked: opts.versions > 0 });
          const error = h('div', { className: 'error' });
          error.setAttribute('role', 'alert');
          const form = h(
            'form',
            { className: 'modal encrypt-dialog' },
            h('h4', {}, opts.title),
            first,
            second,
            h('label', { className: 'check' }, reveal, L('Parolayı göster')),
            h('div', { className: 'warning' }, h('strong', {}, L('Unutulan parola kurtarılamaz.')), ' ' + L('Sıfırlama ya da yedek anahtar yoktur; parola kaybolursa not da kaybolur.')),
            opts.existing
              ? h(
                  'div',
                  { className: 'warning' },
                  L('Yalnız bundan sonraki kayıtlar korunur. Notun daha önce şifresiz (ya da eski parolayla) kaydedilmiş sürümleri git geçmişinde, bulut yedeklerinde ve çöp kutusunda olduğu gibi kalır.'),
                )
              : null,
            opts.versions ? h('label', { className: 'check' }, forget, L`Bu notun Onedaisy Note'taki ${opts.versions} eski sürümünü kalıcı olarak sil (.defter/history)`) : null,
            error,
            h('div', { className: 'actions' }, h('button', { type: 'button', onclick: () => (close(), resolve(null)) }, L('Vazgeç')), h('button', { type: 'submit', className: 'primary' }, opts.button)),
          );
          form.onsubmit = (e) => {
            e.preventDefault();
            const value = first.value;
            if ([...value].length < MIN_PASSWORD) return void ((error.textContent = L`Parola en az ${MIN_PASSWORD} karakter olmalı.`), first.focus());
            if (value !== second.value) return void ((error.textContent = L('İki parola aynı değil.')), second.select());
            first.value = second.value = '';
            close();
            void passwordKey(value).then((key) => resolve({ key, forget: opts.versions > 0 && forget.checked }));
          };
          queueMicrotask(() => first.focus());
          return form;
        },
        () => resolve(null),
      );
    });
  }
  const versionCount = (path: string) => api.listHistory(path).then((l) => l.length, () => 0);

  async function encrypt(path: string) {
    const answer = await askPassword({ title: L`“${noteName(path)}” notunu şifrele`, button: L('Şifrele'), versions: await versionCount(path), existing: true });
    if (!answer) return;
    try {
      let text = '';
      let content = '';
      for (;;) {
        await host.save();
        text = host.liveText(path) ?? (await api.readNote(path));
        if (isEncrypted(text)) return toast(L('Bu not zaten şifreli.'));
        content = await encryptNote(text, answer.key);
        if ((host.liveText(path) ?? text) === text) break; // Şifrelenirken yazıldıysa yeni metinle baştan.
      }
      await api.writeNote(path, content);
      const live = host.liveText(path) ?? text;
      if ((await api.readNote(path)) !== content) throw new Error(L('Dosya doğrulanamadı.'));
      const s = add(path, answer.key, live, content);
      if (live !== text) ((s.dirty = true), schedule(s));
      await host.converted(path);
      if (answer.forget) await api.removeHistory(path);
      toast(answer.forget ? L('Not şifrelendi, yerel eski sürümleri silindi') : L('Not şifrelendi'));
    } catch (err) {
      toast(L`Şifrelenemedi: ${message(err)}`, 'error');
    }
  }

  async function removePassword(path: string) {
    const s = sessions.get(path);
    if (!s) return (showing(path)[0]?.focus(), toast(L('Şifreyi kaldırmak için önce notu parolasıyla aç.')));
    if (!(await confirmDialog(L`“${noteName(path)}” notunun şifresi kaldırılsın mı? Metni diske, aramaya ve eşitlemeye şifresiz olarak yazılacak.`, L('Şifreyi kaldır')))) return;
    try {
      await save(s);
      if (sessions.get(path) !== s) return toast(L('Not bu arada kilitlendi.'));
      let written: string;
      do await api.writeNote(path, (written = s.text), { decrypt: true });
      while (s.text !== written);
      drop(s);
      await host.converted(path);
      toast(L('Notun şifresi kaldırıldı'));
    } catch (err) {
      toast(L`Şifre kaldırılamadı: ${message(err)}`, 'error');
    }
  }

  async function changePassword(path: string) {
    const s = sessions.get(path);
    if (!s) return (showing(path)[0]?.focus(), toast(L('Parolayı değiştirmek için önce notu aç.')));
    const answer = await askPassword({ title: L`“${noteName(path)}” — yeni parola`, button: L('Parolayı değiştir'), versions: await versionCount(path), existing: true });
    if (!answer) return;
    await save(s);
    if (s.dirty || sessions.get(path) !== s) return toast(L`Parola değiştirilmedi: ${s.error ?? L('not kilitlendi')}`, 'error');
    const old = s.key;
    s.key = answer.key;
    s.ready = null;
    s.dirty = true;
    await save(s);
    if (s.error) {
      // Dosya eski parolayla duruyor; oturum da onunla sürer.
      s.key = old;
      s.ready = null;
      return toast(L`Parola değiştirilemedi: ${s.error}`, 'error');
    }
    if (answer.forget) await api.removeHistory(path).catch((err) => toast(message(err), 'error'));
    toast(L('Parola değiştirildi'));
  }

  async function newNote() {
    const path = await host.askName();
    if (!path) return;
    if (host.exists(path)) return toast(L`Zaten var: ${path}`, 'error');
    const answer = await askPassword({ title: L`Yeni şifreli not: ${noteName(path)}`, button: L('Oluştur'), versions: 0, existing: false });
    if (!answer) return;
    try {
      const content = await encryptNote('', answer.key);
      await api.createNote(path, content);
      if ((await api.readNote(path)) !== content) throw new Error(L`Zaten var: ${path}`);
      await host.refresh();
      add(path, answer.key, '', content);
      await host.open(path);
      showing(path)[0]?.focus();
    } catch (err) {
      toast(message(err), 'error');
    }
  }

  // ---------- Dışarıya ----------

  return {
    view,
    encrypt,
    removePassword,
    changePassword,
    newNote,
    lockAll,
    isOpen: (path: string) => sessions.has(path),
    /** Kaydedilmemiş ya da kaydedilmekte olan şifreli not var mı? */
    pending: () => [...sessions.values()].some((s) => s.dirty || s.busy > 0),
    saveAll: () => Promise.all([...sessions.values()].map(save)).then(() => {}),
    /** Hiçbir sekmede açık olmayan notlar kilitlenir. */
    retain(paths: Set<string>) {
      for (const s of sessions.values()) {
        if (paths.has(s.path)) s.told = false;
        else void lock(s).then((ok) => {
          if (ok || s.told) return;
          s.told = true;
          toast(L`“${noteName(s.path)}” kaydedilemedi: ${s.error}. Notu yeniden açarsan son metnin duruyor.`, 'error');
        });
      }
    },
    renamed(remap: (path: string) => string) {
      for (const s of [...sessions.values()]) {
        const next = remap(s.path);
        if (next === s.path) continue;
        sessions.delete(s.path);
        s.path = next;
        sessions.set(next, s);
      }
    },
    /** Silinen notların bellekteki metni bırakılır. */
    discard(gone: (path: string) => boolean) {
      for (const s of [...sessions.values()]) if (gone(s.path)) drop(s);
    },
    /** Kasada değişen dosyalar: başka pencere, eşitleme ya da kendi kaydımız. */
    async changed(paths: string[]) {
      const mine = new Set([...sessions.keys(), ...[...views].map((v) => v.path())].filter((p): p is string => !!p && paths.includes(p)));
      for (const path of mine) {
        const s = sessions.get(path);
        await s?.saving;
        const disk = await api.readNote(path).catch(() => null);
        if (disk == null || disk === s?.base || (s && (s.dirty || s.busy))) continue; // Kaydedilmemiş metin esastır.
        if (!isEncrypted(disk)) {
          if (s) drop(s);
          await host.converted(path);
          continue;
        }
        if (s) {
          const text = await decryptNote(disk, s.key).catch(() => null);
          if (s.dirty || s.busy || sessions.get(path) !== s) continue;
          if (text != null) {
            s.base = disk;
            s.text = text;
            s.state = null;
            for (const v of showing(path)) v.replace(text);
            continue;
          }
          drop(s); // Parola başka yerde değişmiş.
        }
        for (const v of showing(path)) v.redraw();
      }
    },
  };
}
export type LockedView = ReturnType<ReturnType<typeof createLocked>['view']>;
