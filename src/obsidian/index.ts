// Obsidian eklentileri için uyumluluk katmanının yöneticisi: keşif, etkinleştirme, yükleme (CommonJS sarmalayıcı
// + require), kapatma ve Eklentiler penceresindeki bölüm. Tam uyumluluk mümkün değildir; amaç yaygın alt kümeyi
// gerçekten çalıştırmak ve geri kalanını uygulamayı düşürmeden, eklenti başına raporlayarak karşılamaktır.
import type { Extension } from '@codemirror/state';
import { LANG_KEY } from '../../shared/i18n.js';
import { RequireError, resolveModule } from '../../shared/obsidian/require.js';
import { compareVersions } from '../../shared/obsidian/util.js';
import { moment } from '../../shared/obsidian/moment.js';
import { setExtraExtensions } from '../editor';
import type { createPlugins } from '../plugins';
import { L, lang } from '../i18n';
import { h } from '../ui';
import { API_VERSION, App, appFor, CONTEXTS, coreExtensions, moduleFor, type Internals } from './api';
import { CM_MODULES } from './cm';
import { installDomHelpers } from './dom';
import { hooks, safely } from './events';
import './obsidian.css';
import { rt, type DefterApi, type ObsidianHost, type PluginContext } from './runtime';
import { facade } from './soft';
import { openSettingTab } from './ui';
import type { Workspace } from './workspace';

export type { ObsidianHost };

export interface ObsidianInfo {
  /** Klasör adı (`.obsidian/plugins/<id>`). */
  id: string;
  manifestId: string;
  name: string;
  version: string;
  author: string;
  authorUrl: string;
  description: string;
  minAppVersion: string;
  isDesktopOnly: boolean;
  css: string;
  error: string;
}

interface Loaded {
  info: ObsidianInfo;
  ctx: PluginContext & Internals;
  instance: any;
  dispose: () => void;
}

type Factory = (module: { exports: any }, exports: any, require: (name: string) => unknown, global: Window, process: unknown) => void;
declare global {
  interface Window {
    __defterObsidianDefine?: (id: string, factory: Factory) => void;
  }
}

const message = (err: unknown) => String((err as Error)?.message ?? err);
const WARNING =
  L('Obsidian eklentileri bu uygulama için yazılmamış, üçüncü kişilerin kodlarıdır. Etkinleştirdiğin eklenti arayüzün yetkileriyle çalışır: kasandaki bütün notları okuyabilir, değiştirebilir, silebilir ve https üzerinden internete bağlanabilir (Node.js ve kasa dışındaki dosyalara erişemez). Yalnızca güvendiğin, kaynağını bildiğin eklentileri etkinleştir.');

export function createObsidian(defter: ReturnType<typeof createPlugins>, host: ObsidianHost) {
  rt.host = host;
  let infos: ObsidianInfo[] = [];
  const loaded = new Map<string, Loaded>();
  const errors = new Map<string, string>();
  /** Eklenti kimliği -> dokunduğu desteklenmeyen API üyeleri ('*': window.app üzerinden, sahibi bilinmeyen). */
  const reports = new Map<string, Set<string>>();
  let core: { dispose: () => void; root: string } | null = null;
  let redraw: () => void = () => {};
  const pending = new Map<string, Factory>();

  const key = (name: string) => `${name}:${host.vaultRoot() ?? ''}`;
  const enabled = () => host.store.get<string[]>(key('obsidian-plugins'), []);
  function setEnabled(ids: string[]) {
    host.store.set(key('obsidian-plugins'), ids);
    void rt.call('setEnabled', ids).catch(() => {});
  }
  const recorder = (id: string) => (path: string) => {
    let set = reports.get(id);
    if (!set) reports.set(id, (set = new Set()));
    if (set.size < 200 && !set.has(path)) {
      set.add(path);
      redraw();
    }
  };

  hooks.error = (what, err) => {
    console.error('[obsidian]', what, err);
    host.notice(L`Obsidian eklentisi hatası (${what}): ${message(err)}`, 'error');
  };

  function applyExtensions() {
    const list: Extension[] = core ? [...coreExtensions] : [];
    for (const p of loaded.values()) list.push(...p.ctx.extensions);
    try {
      setExtraExtensions(list);
    } catch (err) {
      // Bozuk bir uzantı editörü kilitlemesin: eklenti uzantıları bırakılır ve hata gösterilir.
      setExtraExtensions(core ? [...coreExtensions] : []);
      host.notice(L`Editör uzantısı uygulanamadı: ${message(err)}`, 'error');
    }
  }

  const themeObserver = new MutationObserver(() => themeClasses(true));
  function themeClasses(on: boolean) {
    const dark = document.documentElement.dataset.theme !== 'light';
    document.body.classList.toggle('theme-dark', on && dark);
    document.body.classList.toggle('theme-light', on && !dark);
    document.body.classList.toggle('obsidian-compat', on);
    if (on) rt.app?.workspace.trigger('css-change');
  }

  /** İlk eklenti yüklenirken: App kurulur, DOM yardımcıları eklenir, uygulama olayları bağlanır. */
  async function ensureCore() {
    const root = host.vaultRoot() ?? '';
    if (core?.root === root) return;
    core?.dispose();
    installDomHelpers();
    // Eklentiler arayüz dilini Obsidian'daki gibi localStorage 'language' kaydından da okur ve kaydın yokluğunu İngilizce
    // sayar; bizde kayıt yokken dil Türkçedir. Değerler ('tr', 'en') Obsidian'ın dil kodlarıyla aynıdır.
    if (localStorage.getItem(LANG_KEY) == null) localStorage.setItem(LANG_KEY, lang());
    const app = new App();
    rt.app = app;
    const ws = app.workspace as Workspace;
    ws.panelFor = (pluginId, title) => loaded.get(pluginId)?.ctx.defter.addPanel(title) ?? null;
    ws.onUpdateOptions = applyExtensions;
    app.vault.sync();
    const reg = defter.external('obsidian', L('Obsidian uyumluluk katmanı'));
    reg.api.on('vault-change', () => void app.vault.sync());
    reg.api.on('note-save', (path: string) => app.vault.noteSaved(path));
    reg.api.on('note-open', () => ws.fileOpened());
    const offVault = window.api.onVaultChanged((paths) => app.vault.noteChanged(paths));
    const onResize = () => ws.trigger('resize');
    window.addEventListener('resize', onResize);
    // Obsidian'ın genel nesneleri: window.app ve window.moment.
    // (`window.app` normalde #app öğesine giden adlı erişimdir; kendi özelliği olarak tanımlanınca onu örter,
    // silinince eski haline döner.)
    const g = window as any;
    const had = { app: Object.hasOwn(g, 'app'), moment: 'moment' in g };
    if (!had.app) Object.defineProperty(g, 'app', { value: appFor(app, '*', recorder('*')), configurable: true, writable: true, enumerable: false });
    if (!had.moment) g.moment = moment;
    themeClasses(true);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    core = {
      root,
      dispose() {
        reg.dispose();
        offVault();
        window.removeEventListener('resize', onResize);
        themeObserver.disconnect();
        themeClasses(false);
        if (!had.app) delete g.app;
        if (!had.moment) delete g.moment;
        core = null;
        applyExtensions();
      },
    };
    applyExtensions();
    void app.metadataCache.warmUp();
    queueMicrotask(() => ws.setReady());
  }

  /** main.js'i ana sürecin ürettiği CommonJS sarmalayıcısıyla <script> olarak yükler. */
  function loadScript(id: string): Promise<Factory> {
    window.__defterObsidianDefine = (pluginId, factory) => void pending.set(pluginId, factory);
    return new Promise((resolve, reject) => {
      const src = `defter-plugin://o/${encodeURIComponent(id)}/main.js?v=${Date.now()}`;
      const script = document.createElement('script');
      let syntax = '';
      const onError = (e: ErrorEvent) => {
        if (e.filename?.startsWith(src.split('?')[0])) syntax = L`${e.message} (satır ${Math.max(1, e.lineno - 1)})`;
      };
      const done = () => {
        window.removeEventListener('error', onError);
        script.remove();
      };
      window.addEventListener('error', onError);
      script.onload = () => {
        done();
        const factory = pending.get(id);
        pending.delete(id);
        if (factory) resolve(factory);
        else reject(new Error(syntax ? L`main.js çalıştırılamadı: ${syntax}` : L('main.js çalıştırılamadı (sözdizimi hatası olabilir)')));
      };
      script.onerror = () => {
        done();
        reject(new Error(L('main.js yüklenemedi')));
      };
      script.src = src;
      document.head.append(script);
    });
  }

  function unload(id: string) {
    const plugin = loaded.get(id);
    if (!plugin) return;
    safely(L`${plugin.info.name} kapatılırken`, () => plugin.instance?.unload());
    (rt.app.workspace as Workspace).unregisterViews(id);
    for (const cmd of plugin.ctx.commands.keys()) delete rt.app.commands.commands[cmd];
    delete rt.app.plugins.plugins[plugin.info.manifestId];
    delete rt.app.plugins.manifests[plugin.info.manifestId];
    rt.app.plugins.enabledPlugins.delete(plugin.info.manifestId);
    plugin.dispose();
    loaded.delete(id);
    rt.contexts.delete(id);
    applyExtensions();
  }

  async function load(info: ObsidianInfo) {
    unload(info.id);
    errors.delete(info.id);
    reports.delete(info.id);
    if (info.error) return void errors.set(info.id, info.error);
    await ensureCore();
    const reg = defter.external('obsidian:' + info.id, info.name);
    const record = recorder(info.id);
    const ctx: PluginContext & Internals = {
      id: info.id,
      folder: info.id,
      defter: reg.api as unknown as DefterApi,
      unsupported: record,
      app: appFor(rt.app, info.id, record),
      settingTabs: [],
      extensions: [],
      commands: new Map(),
    };
    rt.contexts.set(info.id, ctx);
    const entry: Loaded = { info, ctx, instance: null, dispose: reg.dispose };
    loaded.set(info.id, entry);
    try {
      if (info.css) ctx.defter.addStyle(info.css);
      const factory = await loadScript(info.id);
      const obsidian = moduleFor(ctx);
      const registry: Record<string, unknown> = { ...CM_MODULES, obsidian };
      const require = (name: string) => {
        try {
          return resolveModule(name, registry);
        } catch (err) {
          if (err instanceof RequireError) record(`require('${err.module}')`);
          throw err;
        }
      };
      const module = { exports: {} as any };
      const process = { env: {}, platform: /Win/i.test(navigator.platform) ? 'win32' : /Mac/i.test(navigator.platform) ? 'darwin' : 'linux', versions: {}, argv: [], cwd: () => '/' };
      factory.call(window, module, module.exports, require, window, process);
      const PluginClass = module.exports?.default ?? module.exports;
      if (typeof PluginClass !== 'function') throw new Error(L('main.js bir Plugin sınıfı dışa aktarmıyor'));
      const manifest = {
        id: info.manifestId,
        name: info.name,
        version: info.version,
        author: info.author,
        authorUrl: info.authorUrl,
        description: info.description,
        minAppVersion: info.minAppVersion,
        isDesktopOnly: info.isDesktopOnly,
        dir: `.obsidian/plugins/${info.id}`,
      };
      CONTEXTS.set(manifest, ctx);
      const instance = new PluginClass(ctx.app, manifest);
      entry.instance = instance;
      rt.app.plugins.plugins[info.manifestId] = instance;
      rt.app.plugins.manifests[info.manifestId] = manifest;
      rt.app.plugins.enabledPlugins.add(info.manifestId);
      if (typeof instance.load !== 'function') throw new Error(L('Dışa aktarılan sınıf obsidian.Plugin sınıfından türemiyor'));
      await instance.load();
      applyExtensions();
    } catch (err) {
      errors.set(info.id, message(err));
      console.error('[obsidian]', info.id, err);
      unload(info.id);
      host.notice(L`Obsidian eklentisi yüklenemedi (${info.name}): ${message(err)}`, 'error');
    }
  }

  function unloadAll() {
    for (const id of [...loaded.keys()]) unload(id);
    core?.dispose();
    errors.clear();
    reports.clear();
  }

  /** Listeyi yeniler ve etkin eklentileri (yeniden) yükler. */
  async function reload() {
    unloadAll();
    infos = host.vaultRoot() ? await rt.call('list').catch(() => []) : [];
    const on = enabled().filter((id) => infos.some((i) => i.id === id));
    await rt.call('setEnabled', on).catch(() => {});
    for (const info of infos) if (on.includes(info.id)) await load(info);
    redraw();
    return infos;
  }

  async function toggle(info: ObsidianInfo, on: boolean) {
    if (on) {
      if (!host.store.get<boolean>(key('obsidian-warned'), false)) {
        if (!(await host.confirm(WARNING, L('Anladım, etkinleştir')))) return false;
        host.store.set(key('obsidian-warned'), true);
      }
      setEnabled([...enabled().filter((id) => id !== info.id), info.id]);
      await load(info);
    } else {
      setEnabled(enabled().filter((id) => id !== info.id));
      unload(info.id);
      errors.delete(info.id);
      if (!loaded.size) core?.dispose();
    }
    return true;
  }

  /** Eklentiler penceresine eklenen bölüm. */
  function section(): HTMLElement {
    const rows = h('div', { className: 'plugin-list ob-plugin-list' });
    const draw = () => {
      rows.replaceChildren(
        ...(infos.length
          ? infos.map((info) => {
              const box = h('input', { type: 'checkbox', checked: enabled().includes(info.id) });
              box.onchange = async () => {
                box.disabled = true;
                const ok = await toggle(info, box.checked);
                if (!ok) box.checked = false;
                draw();
              };
              const plugin = loaded.get(info.id);
              const error = errors.get(info.id) ?? (info.error || null);
              const report = [...(reports.get(info.id) ?? [])];
              const meta = [
                info.author && L`Yazar: ${info.author}`,
                info.isDesktopOnly && L('yalnız masaüstü'),
                info.minAppVersion && (compareVersions(info.minAppVersion, API_VERSION) > 0 ? L`en az Obsidian ${info.minAppVersion} (bu katmanın karşıladığından yeni)` : L`en az Obsidian ${info.minAppVersion}`),
              ].filter(Boolean);
              const tabs = plugin?.ctx.settingTabs ?? [];
              return h(
                'div',
                { className: 'plugin-row ob-plugin-row', dataset: { obsidian: info.id, state: plugin ? 'loaded' : error ? 'error' : 'off' } },
                box,
                h(
                  'div',
                  { className: 'ob-plugin-body' },
                  h('div', { className: 'name' }, info.name, info.version ? h('span', { className: 'version' }, info.version) : null),
                  info.description ? h('div', { className: 'desc' }, info.description) : null,
                  meta.length ? h('div', { className: 'desc ob-meta' }, meta.join(' · ')) : null,
                  error ? h('div', { className: 'error' }, L`Yüklenemedi: ${error}`) : null,
                  plugin && !report.length ? h('div', { className: 'desc ob-ok' }, L('Yüklendi; desteklenmeyen API kullanımı görülmedi (şimdiye kadar).')) : null,
                  report.length
                    ? h(
                        'details',
                        { className: 'ob-report' },
                        h('summary', {}, L`Desteklenmeyen API kullanımı: ${report.length} üye`),
                        h('div', { className: 'ob-report-list' }, ...report.map((r) => h('code', {}, r))),
                      )
                    : null,
                ),
                tabs.length
                  ? h('button', { className: 'ob-settings-btn', onclick: () => tabs.forEach((tab) => openSettingTab(tab, L`${info.name} — ayarlar`)) }, L('Ayarlar'))
                  : null,
              );
            })
          : [h('div', { className: 'tree-empty' }, L('Bu kasada Obsidian eklentisi yok (.obsidian/plugins/<kimlik>/ klasörüne kopyalanır).'))]),
      );
      const global = [...(reports.get('*') ?? [])];
      if (global.length) rows.append(h('div', { className: 'desc ob-meta' }, L`window.app üzerinden (hangi eklenti olduğu bilinmiyor): ${global.join(', ')}`));
    };
    redraw = () => rows.isConnected && draw();
    draw();
    return h(
      'div',
      { className: 'ob-section' },
      h('h4', {}, L('Obsidian eklentileri (uyumluluk katmanı)')),
      h(
        'div',
        { className: 'plugin-warning' },
        L('Deneysel. Obsidian API\'sinin yaygın bir alt kümesi karşılanır; Node.js/Electron modülü, özel görünüm ya da Obsidian\'ın iç yapılarını kullanan eklentiler çalışmaz ya da eksik çalışır. Eklentiler notlarını okuyup değiştirebilir ve internete bağlanabilir; hepsi kapalı başlar. Her eklentinin altında dokunduğu desteklenmeyen API üyeleri listelenir.'),
      ),
      rows,
      h('div', { className: 'actions' }, h('button', { onclick: () => void rt.call('openFolder') }, L('Obsidian eklenti klasörünü aç'))),
    );
  }

  return {
    reload,
    unloadAll,
    section,
    list: () => infos,
    isLoaded: (id: string) => loaded.has(id),
    error: (id: string) => errors.get(id) ?? null,
    /** Eklentinin dokunduğu desteklenmeyen API üyeleri. */
    report: (id: string) => [...(reports.get(id) ?? [])],
    /** Testler ve hata ayıklama için: yüklü eklenti örneği. */
    instance: (id: string) => loaded.get(id)?.instance ?? null,
  };
}

export { facade };
