// Git ile eşitleme arayüzü: alt köşedeki düğme ve durum göstergesi, çakışma penceresi,
// Ayarlar > Eşitleme bölümü, otomatik eşitleme. Git'i çalıştıran kod electron/gitsync.js içindedir.
import { conflictKindLabel } from '../shared/gitsync.js';
import { L, locale } from './i18n';
import { icon } from './icons';
import './styles/gitsync.css';
import type { GitChoice, GitConflict, GitResult, GitStatus } from './types';
import { h, isModalOpen, openModal, toast } from './ui';

export interface SyncHost {
  /** Ek pencere ("Yeni pencerede aç"): eşitlemeyi başlatmaz, yalnız kaydetme isteklerine uyar. */
  popout: boolean;
  vaultRoot(): string | null;
  /** Bütün açık notları kaydeder. */
  save(): Promise<void>;
  /** Diskte değişen dosyalar: indeks, ağaç ve açık notlar yenilenir. */
  reload(paths: string[]): Promise<void>;
  openSettings(): void;
}

interface Options {
  /** Dakika; 0 kapalı. */
  auto: number;
  onStart: boolean;
}
const INTERVALS = [0, 5, 10, 30, 60];
const SYNC_ICON = '<path d="M20 11a8 8 0 0 0-14.3-4.3L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.3L20 15.5"/><path d="M20 20v-4.5h-4.5"/>';

const api = window.api;
let host: SyncHost | null = null;
let status: GitStatus | null = null;
let lastResult: GitResult | null = null;
let running = false;
let timer: ReturnType<typeof setInterval> | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
/** Açık ayarlar bölümünü yeniden çizer (bölüm açık değilse null). */
let redrawSection: (() => void) | null = null;
let button: HTMLButtonElement | null = null;

// ---------- Seçenekler (kasa başına, localStorage) ----------

const optionsKey = () => 'gitsync:' + (host?.vaultRoot() ?? '');
function options(): Options {
  try {
    const raw = JSON.parse(localStorage.getItem(optionsKey()) ?? '{}');
    return { auto: INTERVALS.includes(raw?.auto) ? raw.auto : 0, onStart: raw?.onStart === true };
  } catch {
    return { auto: 0, onStart: false };
  }
}
function setOptions(patch: Partial<Options>) {
  localStorage.setItem(optionsKey(), JSON.stringify({ ...options(), ...patch }));
  schedule();
}

// ---------- Düzenlemeyi durdurma ----------
// Birleştirme çalışma ağacını değiştirirken (kısa bir an) editöre yazılmamalı: yoksa eski metin
// üzerine yapılan düzenleme, çekilen sürümün üzerine kaydedilirdi.

let blocked = false;
let blockTimer: ReturnType<typeof setTimeout> | undefined;
const shield = h('div', { id: 'sync-shield' });
function block(on: boolean) {
  clearTimeout(blockTimer);
  blocked = on;
  if (on) {
    document.body.append(shield);
    blockTimer = setTimeout(() => block(false), 20000); // Ana süreçten haber gelmezse kilitli kalmasın.
  } else shield.remove();
}
for (const type of ['keydown', 'keypress', 'beforeinput', 'paste', 'cut', 'drop', 'compositionstart'] as const) {
  window.addEventListener(
    type,
    (e) => {
      if (!blocked) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}

// ---------- Durum göstergesi ----------

type Indicator = 'hidden' | 'setup' | 'idle' | 'pending' | 'busy' | 'error' | 'conflict';

function indicator(): Indicator {
  if (!status?.git || !status.repo || status.blocked) return 'hidden'; // blocked: GitHub yöntemi kullanılıyor (src/ghsync.ts)
  if (running || status.busy) return 'busy';
  if (status.merging || lastResult?.outcome === 'conflict') return 'conflict';
  if (lastResult && !lastResult.ok && !['no-remote', 'busy'].includes(lastResult.outcome)) return 'error';
  if (!status.remote) return 'setup';
  if (status.changed || status.ahead || status.behind || !status.upstream) return 'pending';
  return 'idle';
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : L('hiç@@eşitleme'));

/** Durumun tek satırlık özeti (düğme ipucu ve ayarlar). */
function summary(): string {
  const s = status;
  if (!s) return L('Durum okunuyor…');
  if (!s.git) return L('Git kurulu değil.');
  if (!s.repo) return L('Bu kasa henüz bir git deposu değil.');
  const bits = [s.detached ? L('ayrık HEAD') : L`${s.branch} dalı`];
  if (s.merging) bits.push(L('yarım kalmış birleştirme'));
  if (s.rebasing) bits.push(L('yarım kalmış rebase'));
  if (s.changed) bits.push(L`${s.changed} dosyada kaydedilmemiş değişiklik`);
  if (s.ahead) bits.push(L`${s.ahead} kayıt gönderilecek`);
  if (s.behind) bits.push(L`${s.behind} kayıt alınacak`);
  if (s.remote && !s.upstream) bits.push(L('henüz gönderilmedi'));
  if (!s.remote) bits.push(L('uzak depo yok'));
  else if (!s.changed && !s.ahead && !s.behind && s.upstream && !s.merging) bits.push(L('güncel'));
  bits.push(L`son eşitleme: ${when(s.lastSync)}`);
  return bits.join(' · ');
}

function renderButton() {
  if (!button) return;
  const state = indicator();
  button.hidden = state === 'hidden';
  button.dataset.state = state;
  const lead =
    state === 'busy' ? L('Eşitleniyor…') :
    state === 'conflict' ? L('Eşitleme çakışması — çözmek için tıkla') :
    state === 'error' ? L`Eşitlenemedi: ${lastResult?.message ?? ''}` :
    state === 'setup' ? L('Eşitleme: uzak depo adresini ayarla') :
    L('Şimdi eşitle');
  button.title = `${lead}\n${summary()}`;
}

/** Ayarlar bölümü için: kasa bir git deposu mu, uzak adresi var mı? */
export async function gitRepoOpen() {
  await refreshStatus();
  return { repo: !!status?.repo, remote: !!status?.remote && !status.blocked };
}

export async function refreshStatus() {
  if (!host?.vaultRoot() || host.popout) return;
  status = await api.gitStatus().catch(() => null);
  renderButton();
  redrawSection?.();
}
/** Dosyalar değişince durum biraz sonra yeniden okunur (her tuşta git çalışmasın). */
function refreshSoon() {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => void refreshStatus(), 1500);
}

// ---------- Eşitleme ----------

/**
 * Açık notları kaydeder ve eşitler. manual: kullanıcı başlattı (sonuç bildirilir, çakışma penceresi açılır);
 * otomatik eşitleme sessizdir, yalnız yeni bir sorun çıktığında haber verir.
 */
export async function syncNow(manual = true): Promise<void> {
  if (!host || !host.vaultRoot()) return;
  if (host.popout) return void (manual && toast(L('Eşitleme ana pencereden yapılır.')));
  if (running) return void (manual && toast(L('Eşitleme zaten sürüyor.')));
  if (!manual && (isModalOpen() || !status?.repo || !status.remote || status.merging || status.blocked)) return;
  if (manual && status && (!status.git || !status.repo)) return host.openSettings();
  running = true;
  renderButton();
  redrawSection?.();
  const previous = lastResult?.outcome;
  let result: GitResult | null = null;
  try {
    await host.save();
    result = await api.gitSync();
  } catch (err) {
    result = failure(err);
  } finally {
    running = false;
  }
  await finish(result, manual, previous);
}

const failure = (err: unknown): GitResult => ({
  ok: false, outcome: 'error', committed: 0, pushed: 0, pulled: 0, files: [], conflicts: [],
  message: L('Eşitleme çalıştırılamadı.'), detail: err instanceof Error ? err.message : String(err),
});

async function finish(result: GitResult, manual: boolean, previous?: string) {
  if (result.outcome !== 'busy') lastResult = result;
  await refreshStatus();
  if (result.outcome === 'conflict') {
    if (manual) conflictDialog(result);
    else if (previous !== 'conflict') toast(L('Eşitleme çakışması var. Çözmek için eşitle düğmesine tıkla.'), 'error');
  } else if (manual) {
    if (result.outcome === 'no-remote') host?.openSettings();
    toast(result.message, result.ok ? 'info' : 'error');
  } else if (!result.ok && result.outcome !== previous && result.outcome !== 'busy' && result.outcome !== 'offline') {
    toast(L`Otomatik eşitleme: ${result.message}`, 'error');
  }
}

/** Çakışan dosyalar için seçim penceresi. Uygulanana kadar kasada hiçbir şey birleştirilmiş değildir. */
function conflictDialog(first: GitResult) {
  openModal(
    (close) => {
      let result = first;
      const choices = new Map<string, GitChoice>();
      const list = h('div', { className: 'sync-conflicts' });
      const error = h('div', { className: 'error' });
      const detail = h('pre', { className: 'sync-raw' });
      const apply = h('button', { className: 'primary sync-apply' }, L('Uygula ve eşitle'));
      const cancel = h('button', { className: 'sync-cancel' }, L('Vazgeç'));
      const LABELS: [GitChoice, string, string][] = [
        ['mine', L('Benimkini tut'), L('Bu bilgisayardaki sürüm kalır; uzaktaki sürüm geçmişte durur.')],
        ['theirs', L('Uzaktakini al'), L('Uzak depodaki sürüm alınır; buradaki sürüm geçmişte durur.')],
        ['both', L('İkisini de tut'), L('Buradaki sürüm yerinde kalır; uzaktaki, yanına “Ad (çakışma tarih)” adıyla yazılır.')],
      ];
      const row = (c: GitConflict) => {
        if (!choices.has(c.path)) choices.set(c.path, 'both');
        const picks = h('div', { className: 'segmented' });
        for (const [id, label, title] of LABELS) {
          const btn = h('button', { className: choices.get(c.path) === id ? 'active' : '', title, dataset: { choice: id } }, label);
          btn.onclick = () => {
            choices.set(c.path, id);
            for (const b of picks.children) b.classList.toggle('active', b === btn);
          };
          picks.append(btn);
        }
        return h(
          'div',
          { className: 'sync-conflict', dataset: { path: c.path } },
          h('div', { className: 'info' }, h('div', { className: 'name', title: c.path }, c.path), h('div', { className: 'desc' }, conflictKindLabel(c.kind))),
          picks,
        );
      };
      const draw = () => {
        for (const p of [...choices.keys()]) if (!result.conflicts.some((c) => c.path === p)) choices.delete(p);
        list.replaceChildren(...result.conflicts.map(row));
      };
      const setBusy = (busy: boolean) => {
        apply.disabled = cancel.disabled = busy;
        apply.textContent = busy ? L('Eşitleniyor…') : L('Uygula ve eşitle');
      };
      apply.onclick = async () => {
        setBusy(true);
        error.textContent = '';
        detail.textContent = '';
        running = true;
        renderButton();
        let next: GitResult;
        try {
          await host!.save();
          next = await api.gitResolve(Object.fromEntries(choices));
        } catch (err) {
          next = failure(err);
        } finally {
          running = false;
        }
        if (next.outcome !== 'busy') lastResult = next;
        await refreshStatus();
        setBusy(false);
        if (next.ok) {
          close();
          return toast(next.message);
        }
        if (next.outcome === 'conflict') {
          // Bu arada başka dosyalar da çakışır olmuş: yeni liste için seçim istenir.
          result = next;
          draw();
          error.textContent = L('Çakışan dosyalar değişti; seçimleri gözden geçir.');
          return;
        }
        error.textContent = next.message;
        detail.textContent = next.detail;
      };
      cancel.onclick = async () => {
        // Olağan durumda birleştirme zaten geri alınmıştır; yalnız yarım kalmış bir birleştirme varsa iptal edilir.
        if (result.merging) {
          setBusy(true);
          const res = await api.gitAbort().catch(failure);
          setBusy(false);
          if (!res.ok) {
            error.textContent = res.message;
            detail.textContent = res.detail;
            return;
          }
          lastResult = null;
          toast(res.message);
          await refreshStatus();
        }
        close();
      };
      draw();
      queueMicrotask(() => apply.focus());
      return h(
        'div',
        { className: 'modal sync-conflict-dialog' },
        h('h4', {}, L('Eşitleme çakışması')),
        h(
          'div',
          { className: 'message' },
          first.merging
            ? L('Depoda yarım kalmış bir birleştirme var. Her dosya için hangi sürümün kalacağını seç ya da birleştirmeyi iptal et.')
            : L('Aşağıdaki dosyalar hem bu bilgisayarda hem uzak depoda değişmiş. Henüz hiçbir şey birleştirilmedi; notların olduğu gibi duruyor. Her dosya için hangi sürümün kalacağını seç.'),
        ),
        list,
        error,
        detail,
        h('div', { className: 'actions' }, cancel, apply),
      );
    },
    () => {},
  );
}

// ---------- Otomatik eşitleme ----------

function schedule() {
  clearInterval(timer);
  timer = undefined;
  if (!host || host.popout || !host.vaultRoot()) return;
  const minutes = options().auto;
  if (minutes) timer = setInterval(() => void syncNow(false), minutes * 60_000);
}

/** Kasa açıldı ya da değişti: durum okunur, istenmişse açılışta eşitlenir, zamanlayıcı kurulur. */
export async function syncVaultOpened() {
  status = null;
  lastResult = null;
  renderButton();
  schedule();
  if (!host || host.popout || !host.vaultRoot()) return;
  await refreshStatus();
  if (options().onStart) void syncNow(false);
}

export function initGitSync(appHost: SyncHost) {
  host = appHost;
  // Kaydetme ve yeniden okuma istekleri her pencerede (ek pencereler dahil) karşılanır.
  api.onGitFlush(({ id, block: stop }) => {
    if (stop) block(true);
    void appHost.save().catch(() => {}).finally(() => api.gitFlushed(id));
  });
  api.onGitMerged(({ id, files }) => {
    void (files.length ? appHost.reload(files) : Promise.resolve())
      .catch(() => {})
      .finally(() => {
        block(false);
        void api.gitFlushed(id);
      });
  });
  api.onGitState(({ busy }) => {
    if (!busy) block(false);
    if (status) status.busy = busy;
    renderButton();
  });
  if (appHost.popout) return;

  button = h('button', { id: 'sync-btn', className: 'icon-btn', hidden: true });
  const svg = icon('', 16);
  svg.innerHTML = SYNC_ICON;
  button.append(svg, h('span', { className: 'sync-dot' }));
  button.onclick = () => {
    const state = indicator();
    if (state === 'setup') return appHost.openSettings();
    if (state === 'conflict' && lastResult?.outcome === 'conflict' && !status?.merging) return conflictDialog(lastResult);
    void syncNow(true);
  };
  document.getElementById('plugins-btn')?.before(button);
  api.onVaultChanged(refreshSoon);
  window.addEventListener('focus', refreshSoon);
}

// ---------- Ayarlar > Eşitleme ----------

function row(name: string, desc: string | Node | null, ...control: (Node | null | false)[]) {
  return h(
    'div',
    { className: 'setting' },
    h('div', { className: 'info' }, h('div', { className: 'name' }, name), desc ? h('div', { className: 'desc' }, desc) : null),
    h('div', { className: 'control' }, ...control),
  );
}

/** Ayarlar penceresinin "Eşitleme" bölümü. Durum okununca kendini yeniden çizer. */
export function syncSection(): HTMLElement[] {
  const box = h('div', { className: 'sync-settings' });
  let remoteDraft: string | null = null;
  let remoteError = '';
  let working = false;
  // Açılmış ayrıntı kutuları yeniden çizimde açık kalır.
  const open = new Set<string>();
  const keepOpen = (el: HTMLDetailsElement, key: string) => {
    el.open = open.has(key);
    el.ontoggle = () => (el.open ? open.add(key) : open.delete(key));
    return el;
  };

  const act = async (run: () => Promise<GitResult>) => {
    working = true;
    draw();
    const res = await run().catch(failure);
    working = false;
    if (res.outcome !== 'busy') lastResult = res;
    await refreshStatus();
    return res;
  };

  function draw() {
    if (!box.isConnected && box.childElementCount) return void (redrawSection = null);
    const s = status;
    const ready = !!s?.git && !!s.repo;
    const off = working || running || !!s?.busy;
    const opts = options();
    const out: (HTMLElement | null)[] = [];

    if (s && !s.git) {
      const link = h('button', { className: 'link sync-git-link', onclick: () => void api.openExternal('https://git-scm.com/downloads') }, 'git-scm.com');
      const [before, after] = L('Eşitleme için bilgisayarında Git kurulu olmalı. Git bulunamadı: {0} adresinden kurup uygulamayı yeniden aç.').split('{0}');
      out.push(h('div', { className: 'settings-note sync-nogit' }, before, link, after));
    } else {
      out.push(
        h(
          'div',
          { className: 'settings-note' },
          L('Kasa, git ile bir uzak depoya (ör. özel bir GitHub deposu) eşitlenir. Kimlik doğrulama git’in kendi ayarlarıyla yapılır (kimlik yöneticisi ya da SSH anahtarı); uygulama parola ya da erişim anahtarı sormaz ve saklamaz.'),
        ),
      );
    }

    const init = h('button', { className: 'sync-init', disabled: off || !s?.git }, L('Depoyu başlat'));
    init.onclick = async () => {
      const res = await act(() => api.gitInit());
      toast(res.message, res.ok ? 'info' : 'error');
    };
    const now = h('button', { className: 'primary sync-now', disabled: off || !ready }, running || s?.busy ? L('Eşitleniyor…') : L('Şimdi eşitle'));
    now.onclick = () => void syncNow(true);
    out.push(row(L('Durum'), h('span', { className: 'sync-status' }, summary()), s?.git && !s.repo ? init : now));

    const url = h('input', {
      className: 'sync-remote', value: remoteDraft ?? s?.remote ?? '', spellcheck: false, disabled: off || !ready,
      placeholder: L('git@github.com:kullanıcı/notlar.git'), ariaLabel: L('Uzak depo adresi'),
    });
    const saveUrl = h('button', { className: 'sync-remote-save', disabled: off || !ready }, L('Kaydet'));
    url.oninput = () => (remoteDraft = url.value);
    url.onkeydown = (e) => e.key === 'Enter' && saveUrl.click();
    saveUrl.onclick = async () => {
      const res = await act(() => api.gitSetRemote(url.value));
      remoteError = res.ok ? '' : res.message;
      if (res.ok) {
        remoteDraft = null;
        toast(res.message);
      }
      draw();
    };
    const remote = row(L('Uzak depo adresi'), L('https://, ssh:// ya da git@sunucu:yol biçiminde. Boş bırakıp kaydetmek adresi kaldırır.'), url, saveUrl);
    remote.classList.add('sync-remote-row');
    if (remoteError) remote.querySelector('.info')!.append(h('div', { className: 'desc bad sync-remote-error' }, remoteError));
    out.push(remote);

    const shown = lastResult ?? (s?.lastResult ? { ok: ['synced', 'up-to-date'].includes(s.lastResult.outcome), message: s.lastResult.message, detail: '', at: s.lastResult.at } : null);
    if (shown) {
      const info = h('div', { className: 'sync-result' + (shown.ok ? '' : ' bad'), dataset: { outcome: lastResult?.outcome ?? s?.lastResult?.outcome ?? '' } }, shown.message);
      const el = h('div', { className: 'setting sync-result-row' }, h('div', { className: 'info' }, h('div', { className: 'name' }, L('Son sonuç')), info));
      if (shown.detail) {
        el.querySelector('.info')!.append(keepOpen(h('details', { className: 'sync-detail' }, h('summary', {}, L('Ayrıntı (git çıktısı)')), h('pre', { className: 'sync-raw' }, shown.detail)), 'detail'));
      }
      if (lastResult?.outcome === 'conflict' || s?.merging) {
        const solve = h('button', { className: 'sync-solve', disabled: off }, L('Çakışmayı çöz'));
        solve.onclick = () => (lastResult?.outcome === 'conflict' && !s?.merging ? conflictDialog(lastResult) : void syncNow(true));
        el.append(h('div', { className: 'control' }, solve));
      }
      out.push(el);
    }
    if (s?.files.length) {
      out.push(
        keepOpen(
          h(
            'details',
            { className: 'sync-files' },
            h('summary', {}, L`Kaydedilmemiş değişiklikler (${s.changed})`),
            h('ul', {}, ...s.files.slice(0, 100).map((f) => h('li', {}, h('code', {}, f.code.replace(/\./g, ' ').trim() || '?'), ' ' + f.path))),
          ),
          'files',
        ),
      );
    }

    const auto = h('select', { className: 'sync-auto', ariaLabel: L('Otomatik eşitleme'), disabled: !ready });
    for (const m of INTERVALS) auto.append(h('option', { value: String(m), selected: m === opts.auto }, m ? L`${m} dakikada bir` : L('Kapalı@@eşitleme')));
    auto.onchange = () => setOptions({ auto: Number(auto.value) });
    out.push(row(L('Otomatik eşitleme'), L('Uygulama açıkken belirli aralıklarla eşitler. Çakışma çıkarsa hiçbir şey birleştirilmez, seçimin beklenir.'), auto));
    const onStart = h('input', { type: 'checkbox', className: 'switch sync-onstart', checked: opts.onStart, disabled: !ready, ariaLabel: L('Açılışta eşitle') });
    onStart.onchange = () => setOptions({ onStart: onStart.checked });
    out.push(row(L('Açılışta eşitle'), L('Kasa açılınca bir kez eşitler. Kapanışta eşitleme bilinçli olarak yoktur: kapanırken ağ beklenmez, çakışma sorulamaz.'), onStart));

    // Yeniden çizimde odak ve imleç yerinde kalır (adres yazılırken durum yenilenebilir).
    const active = box.contains(document.activeElement) ? (document.activeElement as HTMLInputElement) : null;
    const caret = active?.classList.contains('sync-remote') ? [active.selectionStart, active.selectionEnd] : null;
    box.replaceChildren(...out.filter((el): el is HTMLElement => !!el));
    const again = active ? box.querySelector<HTMLInputElement>('.' + active.className.split(' ').filter(Boolean).pop()) : null;
    again?.focus();
    if (again && caret) again.setSelectionRange(caret[0], caret[1]);
  }
  redrawSection = draw;
  draw();
  void refreshStatus();
  return [box];
}
