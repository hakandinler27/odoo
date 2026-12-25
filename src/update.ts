// Güncelleme arayüzü: Ayarlar > Hakkında bölümü, "güncelleme hazır" bildirimi ve palet komutu.
// Denetim ve indirme ana süreçte yapılır (electron/updater.js); burada yalnız durum gösterilir.
import { L } from './i18n';
import { describe } from '../shared/update.js';
import type { UpdateInfo, UpdateStatus } from './types';
import { h, toast } from './ui';

export const RELEASES_URL = 'https://github.com/hakandinler27/odoo/releases/latest';
const UNSUPPORTED = L('Güncellemeler yalnızca kurulu Windows uygulamasında çalışır.');

let info: UpdateInfo = { version: '', supported: false, auto: true, status: { state: 'idle' } };
/** Kurulumdan önce çalışır (açık notu kaydetmek için). */
let beforeInstall: (() => unknown) | null = null;
const listeners = new Set<() => void>();
const message = (err: unknown) => String((err as Error)?.message ?? err);

function setStatus(status: UpdateStatus, notify: boolean) {
  const was = info.status.state;
  info = { ...info, status };
  for (const fn of listeners) fn();
  if (notify && status.state === 'ready' && was !== 'ready') readyToast();
}

/** İndirilen sürümü kurar: önce not kaydedilir, sonra uygulama yeniden başlar. */
async function install() {
  try {
    await beforeInstall?.();
    if (!(await window.api.installUpdate())) toast(L('Kurulacak bir güncelleme yok.'), 'error');
  } catch (err) {
    toast(L`Güncelleme kurulamadı: ${message(err)}`, 'error');
  }
}

function readyToast() {
  const { version } = info.status;
  const el = h('div', { className: 'toast toast-action update-toast' }, h('span', {}, L`Onedaisy Note ${version ?? ''} indirildi. Kapatınca ya da yeniden başlatınca kurulur.`));
  el.append(
    h(
      'button',
      {
        onclick: () => {
          el.remove();
          void install();
        },
      },
      L('Şimdi yeniden başlat'),
    ),
  );
  document.getElementById('toasts')?.append(el);
  setTimeout(() => el.remove(), 20000);
}

async function check(announce: boolean) {
  if (!info.supported) return void (announce && toast(UNSUPPORTED));
  if (info.status.state === 'ready') return void (announce && readyToast());
  try {
    if (announce) toast(L('Güncellemeler denetleniyor…'));
    const status = await window.api.checkUpdate();
    // Hazır sürümün bildirimi durum olayıyla zaten gösterilir.
    if (announce && status.state !== 'ready') toast(describe(status) || L('Denetlendi.'), status.state === 'error' ? 'error' : 'info');
  } catch (err) {
    if (announce) toast(L`Denetlenemedi: ${message(err)}`, 'error');
  }
}

/** Palete ve kısayol ayarlarına eklenen komut. */
export const updateCommands = [{ id: 'update-check', label: L('Güncellemeleri denetle'), run: () => check(true) }];

/** notify: "güncelleme hazır" bildirimi bu pencerede gösterilsin mi (ek pencerelerde hayır). */
export function initUpdate(opts: { notify: boolean; beforeInstall?: () => unknown }) {
  beforeInstall = opts.beforeInstall ?? null;
  try {
    window.api.onUpdateStatus((status) => setStatus(status, opts.notify));
    void window.api.updateInfo().then(
      (next) => {
        const status = next.status;
        info = { ...next, status: info.status };
        setStatus(status, opts.notify);
      },
      () => {},
    );
  } catch {
    // Güncelleme köprüsü yoksa bölüm "desteklenmiyor" olarak kalır.
  }
}

/** Ayarlar > Hakkında bölümü. Durum değiştikçe kendini yeniler. */
export function updateSection(): HTMLElement[] {
  const version = h('span', { className: 'value update-version' });
  const status = h('div', { className: 'desc update-status' });
  status.setAttribute('aria-live', 'polite');
  const checkBtn = h('button', { className: 'update-check', onclick: () => void check(false) }, L('Güncellemeleri denetle'));
  const downloadBtn = h('button', { className: 'update-download', onclick: () => void window.api.downloadUpdate().catch(() => {}) }, L('İndir'));
  const installBtn = h('button', { className: 'update-install primary', onclick: () => void install() }, L('Yeniden başlat ve güncelle'));
  const auto = h('input', { type: 'checkbox', className: 'switch update-auto', ariaLabel: L('Güncellemeleri kendiliğinden indir') });
  auto.onchange = async () => {
    try {
      info = { ...(await window.api.setAutoUpdate(auto.checked)), status: info.status };
    } catch (err) {
      toast(message(err), 'error');
    }
    draw();
  };
  const unsupported = h('div', { className: 'settings-note update-unsupported' }, UNSUPPORTED + ' ' + L('Bu çalıştırmada denetim yapılmaz.'));
  const row = (name: string, desc: Node | string | null, ...control: Node[]) =>
    h(
      'div',
      { className: 'setting' },
      h('div', { className: 'info' }, h('div', { className: 'name' }, name), typeof desc === 'string' ? h('div', { className: 'desc' }, desc) : desc),
      h('div', { className: 'control' }, ...control),
    );
  const link = h('a', { href: RELEASES_URL, className: 'update-link' }, 'github.com/hakandinler27/odoo/releases');
  link.onclick = (e) => {
    e.preventDefault();
    void window.api.openExternal(RELEASES_URL);
  };

  let drawn = false;
  function draw() {
    if (!version.isConnected && drawn) return void listeners.delete(draw);
    const s = info.status;
    version.textContent = info.version ? `Onedaisy Note ${info.version}` : 'Onedaisy Note';
    unsupported.hidden = info.supported;
    status.textContent = info.supported ? describe(s) || L('Açılışta ve birkaç saatte bir kendiliğinden denetlenir.') : L('Bu çalıştırmada kullanılamaz.');
    status.classList.toggle('bad', info.supported && s.state === 'error');
    checkBtn.disabled = !info.supported || s.state === 'checking' || s.state === 'downloading';
    checkBtn.hidden = s.state === 'ready';
    downloadBtn.hidden = !(info.supported && s.state === 'available' && !info.auto);
    installBtn.hidden = !(info.supported && s.state === 'ready');
    auto.checked = info.auto;
    auto.disabled = !info.supported;
  }
  draw();
  drawn = true;
  listeners.add(draw);

  return [
    row(L('Sürüm'), L('Bu bilgisayarda çalışan Onedaisy Note sürümü.'), version),
    unsupported,
    row(L('Güncellemeler'), status, checkBtn, downloadBtn, installBtn),
    row(L('Güncellemeleri kendiliğinden indir'), L('Yeni sürüm arka planda iner ve uygulama kapanırken kurulur. Kapalıysa yalnızca haber verilir.'), auto),
    h(
      'div',
      { className: 'settings-note' },
      L('Güncellemeler projenin herkese açık GitHub sürümlerinden alınır: '),
      link,
      L('. Kurulum dosyası imzalı değildir; Windows SmartScreen ilk kurulumda uyarı gösterebilir.'),
    ),
  ];
}
