// GitHub ile eşitleme arayüzü: alt köşedeki düğme, kurulum penceresi, Ayarlar > Eşitleme bölümü ve ne zaman eşitleneceği.
// Eşitlemeyi yapan kod shared/github/ içindedir (masaüstünde electron/github.js, telefonda src/mobile/github.ts çalıştırır).
// Açık notların kaydedilmesi ve yeniden okunması src/gitsync.ts'teki ortak isteklerle (onGitFlush, onGitMerged) yapılır.
import { TRANSIENT } from '../shared/github/messages.js';
import { skipReason } from '../shared/github/paths.js';
import { gitRepoOpen, refreshStatus as refreshGit, syncSection as gitSection, syncNow as gitSyncNow } from './gitsync';
import { L, locale } from './i18n';
import { icon } from './icons';
import './styles/ghsync.css';
import type { GithubResult, GithubStatus } from './types';
import { h, openModal, toast } from './ui';

export interface GithubHost {
  popout: boolean;
  vaultRoot(): string | null;
  openSettings(): void;
}

const ICON = '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.6 4.7 4.7 0 0 1 17.6 18"/><path d="M12 20v-8M9 14.5l3-3 3 3"/>';
const NEW_REPO = 'https://github.com/new?name=notlarim&visibility=private';
const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new?name=Onedaisy+Note&description=Onedaisy+Note&contents=write';
const TOKENS = 'https://github.com/settings/personal-access-tokens';
const SETTLE = 8_000; // Son değişiklikten sonra beklenen süre
const EVERY = 5 * 60_000;
const FOCUS_GAP = 30_000; // Odak her geldiğinde değil, en az bu arayla
const MAX_BACKOFF = 15 * 60_000;

const api = window.api;
const available = !!api.githubStatus;
/** Git yöntemi yalnız masaüstünde vardır. */
const hasGit = 'gitStatus' in api;

let host: GithubHost | null = null;
let status: GithubStatus | null = null;
let last: GithubResult | null = null;
let running = false;
/** Son eşitlemeden sonra kasada değişiklik oldu. */
let dirty = false;
let failures = 0;
let notBefore = 0;
let finishedAt = 0;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
let button: HTMLButtonElement | null = null;
let redrawSection: (() => void) | null = null;

const autoKey = () => 'ghsync-auto:' + (host?.vaultRoot() ?? '');
const autoOn = () => localStorage.getItem(autoKey()) !== '0';

// ---------- Durum göstergesi ----------

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : L('hiç@@eşitleme'));

function state(): 'hidden' | 'busy' | 'ask' | 'error' | 'waiting' | 'pending' | 'idle' {
  if (!status?.connected) return 'hidden';
  if (running || status.busy) return 'busy';
  const shown = last ?? status.last;
  if (shown?.outcome === 'confirm') return 'ask';
  if (!status.hasToken) return 'error';
  if (shown && !shown.ok) return TRANSIENT.has(shown.outcome) ? 'waiting' : 'error';
  return dirty ? 'pending' : 'idle';
}

function progressText(): string {
  const p = status?.progress;
  if (!p) return L('Eşitleniyor…');
  return p.phase === 'download' ? L`Alınıyor… ${p.done} / ${p.total}` : L`Gönderiliyor… ${p.done} / ${p.total}`;
}

function summary(): string {
  if (running || status?.busy) return progressText();
  if (status && !status.hasToken) return L('Bu cihazda erişim anahtarı yok. Anahtarı yeniden yapıştır.');
  const shown = last ?? status?.last;
  const bits = [shown ? shown.message : L('Henüz eşitlenmedi.')];
  if (status?.lastSync) bits.push(L`Son eşitleme: ${when(status.lastSync)}`);
  return bits.join(' ');
}

function render() {
  if (button) {
    const s = state();
    button.hidden = s === 'hidden';
    button.dataset.state = s;
    button.title = button.ariaLabel = `${s === 'busy' ? L('GitHub ile eşitleniyor') : s === 'ask' ? L('Onayın bekleniyor — görmek için tıkla') : L('GitHub ile şimdi eşitle')}\n${summary()}`;
  }
  redrawSection?.();
}

async function refresh() {
  if (!available || !host?.vaultRoot()) return;
  status = await api.githubStatus!().catch(() => null);
  render();
}

// ---------- Eşitleme ----------

const failure = (err: unknown): GithubResult => ({
  ok: false, outcome: 'error', message: L('Eşitleme çalıştırılamadı.'), detail: err instanceof Error ? err.message : String(err), at: new Date().toISOString(),
  pulled: 0, files: [], pushed: 0, conflicts: [], skipped: [], confirm: null, retryAt: null,
});

/**
 * manual: kullanıcı başlattı; sonuç bildirilir, soru varsa sorulur. Kendiliğinden eşitleme sessizdir: yalnız çakışma
 * ya da kullanıcının bir şey yapmasını gerektiren yeni bir sorun çıkınca haber verir.
 */
async function run(manual: boolean, confirm: { key: string; choice: 'delete' | 'restore' } | null = null): Promise<void> {
  if (!available || !host?.vaultRoot()) return;
  if (host.popout) return void (manual && toast(L('Eşitleme ana pencereden yapılır.')));
  if (running) return void (manual && toast(L('Eşitleme zaten sürüyor.')));
  if (manual && !status) await refresh();
  if (!status?.connected || !status.hasToken) return void (manual && host.openSettings());
  if (!manual && (!autoOn() || Date.now() < notBefore)) return;
  const root = host.vaultRoot();
  clearTimeout(settleTimer);
  running = true;
  dirty = false;
  during.clear();
  render();
  const previous = last?.outcome;
  const result = await api.githubSync!(confirm).catch(failure);
  running = false;
  finishedAt = Date.now();
  if (host.vaultRoot() !== root) return void refresh(); // Bu arada başka kasa açıldı.
  if (result.outcome !== 'busy') last = result;
  if (result.ok) failures = notBefore = 0;
  else {
    dirty = true;
    // Geçici sorunlar kısa, kullanıcıyı bekleyenler uzun arayla yeniden denenir.
    const wait = TRANSIENT.has(result.outcome) || ['local', 'error'].includes(result.outcome) ? Math.min(FOCUS_GAP * 2 ** failures++, MAX_BACKOFF) : MAX_BACKOFF;
    notBefore = Math.max(Date.now() + wait, result.retryAt ?? 0);
    if (autoOn()) settleTimer = setTimeout(() => void run(false), notBefore - Date.now() + 500);
  }
  await refresh();
  if (result.ok && during.size) changed([...during]);
  if (result.confirm && manual) return askDelete(result.confirm);
  if (manual) toast(result.message, result.ok ? 'info' : 'error');
  else if (result.conflicts.length) toast(result.message);
  else if (!result.ok && !TRANSIENT.has(result.outcome) && result.outcome !== previous) toast(L`GitHub eşitlemesi: ${result.message}`, 'error');
}

/** "Şimdi eşitle" komutu: kasa hangi yöntemle eşitleniyorsa o; hiçbiri kurulu değilse ayarlar açılır. */
export async function syncCommand() {
  if (!status) await refresh();
  if (status?.connected || !hasGit) return run(true);
  return gitSyncNow();
}

/** Çok sayıda dosya silinecek: yanıt gelene kadar iki tarafta da hiçbir şey silinmez. */
function askDelete(c: NonNullable<GithubResult['confirm']>) {
  openModal(
    (close) => {
      const list = (title: string, paths: string[]) =>
        paths.length
          ? h('details', { className: 'ghsync-list', open: paths.length <= 8 }, h('summary', {}, title), h('ul', {}, ...paths.slice(0, 500).map((p) => h('li', { title: p }, p)), paths.length > 500 && h('li', {}, '…')))
          : null;
      const answer = (choice: 'delete' | 'restore') => () => (close(), void run(true, { key: c.key, choice }));
      const restore = h('button', { className: 'primary ghsync-restore', onclick: answer('restore') }, L('Silme, geri getir'));
      queueMicrotask(() => restore.focus());
      return h(
        'div',
        { className: 'modal ghsync-ask' },
        h('h4', {}, L('Bu dosyalar silinsin mi?')),
        h('div', { className: 'message' }, L('Bu eşitleme çok sayıda dosyayı silecek. Onları bilerek sildiysen onayla; emin değilsen geri getir. Yanıt verene kadar hiçbir şey silinmez.')),
        list(L`Bu cihazdan silinecek (${c.here.length}); .trash klasörüne taşınır`, c.here),
        list(L`GitHub’dan ve öteki cihazlardan silinecek (${c.there.length})`, c.there),
        h('div', { className: 'actions' }, h('button', { onclick: close }, L('Vazgeç')), h('button', { className: 'danger ghsync-delete', onclick: answer('delete') }, L('Evet, sil')), restore),
      );
    },
    () => {},
  );
}

// ---------- Ne zaman ----------

/** Eşitleme sürerken değiştiği bildirilen yollar; bitince değerlendirilir. */
const during = new Set<string>();

/**
 * Kasada değişiklik var: biraz sonra eşitlenir. Bildirim, eşitlemenin az önce yazdığı dosyalar için de gelebilir; kullanıcının
 * aynı nottaki düzenlemesinden ayırt edilemediği için yine eşitlenir (değişiklik yoksa birkaç küçük istektir), yalnız
 * düğmede "bekleyen değişiklik" gösterilmez.
 */
function changed(paths: string[]) {
  const own = (path: string) => Date.now() - finishedAt < 3000 && last?.files?.some((f) => f === path || f.startsWith(path + '/'));
  if (!paths.every(own)) {
    dirty = true;
    render();
  }
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => void run(false), Math.max(SETTLE, notBefore - Date.now() + 500));
}

export async function githubVaultOpened() {
  clearTimeout(settleTimer);
  status = last = null;
  dirty = false;
  failures = notBefore = finishedAt = 0;
  render();
  if (!available || !host || host.popout || !host.vaultRoot()) return;
  await refresh();
  void run(false);
}

export function initGithubSync(appHost: GithubHost) {
  host = appHost;
  if (!available || appHost.popout) return;
  button = h('button', { id: 'ghsync-btn', className: 'icon-btn', hidden: true });
  const svg = icon('', 16);
  svg.innerHTML = ICON;
  button.append(svg, h('span', { className: 'ghsync-dot' }));
  button.onclick = () => void run(true);
  document.getElementById('plugins-btn')?.before(button);

  api.onGithubState?.((s) => {
    if (!status) return;
    Object.assign(status, s);
    render();
  });
  api.onVaultChanged((paths) => {
    if (!status?.connected) return;
    if (running) return void paths.forEach((p) => during.add(p));
    changed(paths);
  });
  const back = () => void (Date.now() - finishedAt > FOCUS_GAP && run(false));
  window.addEventListener('focus', back);
  document.addEventListener('defter:resume', back); // Telefon: uygulamaya dönüldü (src/mobile/shell.ts)
  document.addEventListener('defter:pause', () => void run(false)); // Yarıda kesilirse sonraki açılışta sürer.
  window.addEventListener('online', () => {
    if (last?.outcome === 'offline') failures = notBefore = 0;
    void run(false);
  });
  setInterval(() => void run(false), EVERY);
}

// ---------- Kurulum penceresi ----------

const link = (text: string, url: string) => h('button', { type: 'button', className: 'link', onclick: () => void api.openExternal(url) }, text);

/** renew: depo aynı kalır, yalnız anahtar değişir. */
function setupDialog(renew = false) {
  openModal(
    (close) => {
      const token = h('input', { className: 'ghsync-token', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'github_pat_…', ariaLabel: L('Erişim anahtarı') });
      const repo = h('input', { className: 'ghsync-repo', spellcheck: false, autocapitalize: 'off', value: status?.repo ?? '', placeholder: L('kullanıcı/depo'), ariaLabel: L('Depo') });
      const picks = h('div', { className: 'ghsync-picks' });
      const error = h('div', { className: 'error' });
      error.setAttribute('role', 'alert');
      const ok = h('button', { className: 'primary ghsync-connect' }, renew ? L('Anahtarı kaydet') : L('Bağlan ve eşitle'));
      const cancel = h('button', { onclick: close }, L('Vazgeç'));

      const draw = (repos: string[]) =>
        picks.replaceChildren(
          ...repos.map((name) => {
            const b = h('button', { type: 'button', className: name === repo.value ? 'active' : '' }, name);
            b.onclick = () => ((repo.value = name), draw(repos));
            return b;
          }),
        );
      // Yapıştırılan anahtarın görebildiği depolar yazmadan seçilebilsin.
      let asked = '';
      const look = async () => {
        const value = token.value.trim();
        if (value.length < 30 || value === asked) return;
        asked = value;
        picks.replaceChildren(h('span', { className: 'desc' }, L('Depolar okunuyor…')));
        const res = await api.githubRepos!(value).catch((err) => ({ repos: [], error: String(err?.message ?? err) }));
        if (token.value.trim() !== value) return;
        error.textContent = res.error ?? '';
        if (!repo.value && res.repos.length === 1) repo.value = res.repos[0];
        draw(res.repos.slice(0, 30));
        if (!res.error && !res.repos.length) picks.replaceChildren(h('span', { className: 'desc' }, L('Bu anahtar hiçbir gizli depoyu görmüyor. Depo adını elle yazabilirsin.')));
      };
      token.oninput = () => void look();

      const go = async () => {
        if (ok.disabled) return;
        error.textContent = '';
        if (!token.value.trim() && !(renew && status?.hasToken)) return void ((error.textContent = L('Erişim anahtarını yapıştır.')), token.focus());
        ok.disabled = cancel.disabled = true;
        const label = ok.textContent;
        ok.textContent = L('Denetleniyor…');
        const res = await api.githubConnect!({ token: token.value, repo: repo.value }).catch(failure);
        ok.disabled = cancel.disabled = false;
        ok.textContent = label;
        if (!res.ok) return void (error.textContent = res.message);
        token.value = '';
        close();
        last = null;
        failures = notBefore = 0;
        await refresh();
        void refreshGit();
        void run(true);
      };
      ok.onclick = () => void go();
      for (const input of [token, repo]) {
        input.onkeydown = (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void go();
        };
      }
      queueMicrotask(() => token.focus());

      const step = (title: string, ...body: (Node | string | null)[]) => h('li', {}, h('div', { className: 'name' }, title), h('div', { className: 'desc' }, ...body));
      const tokenStep = step(
        renew ? L('Yeni bir erişim anahtarı oluştur') : L('Yalnız bu depoya izinli bir erişim anahtarı oluştur'),
        link(L('Anahtar sayfasını aç'), NEW_TOKEN),
        h(
          'ul',
          {},
          h('li', {}, L('“Expiration”: anahtarın süresi. Dolunca yenisi istenir; uzun bir süre seç.')),
          h('li', {}, L('“Repository access”: “Only select repositories” seçeneğini işaretle ve not deposunu seç.')),
          h('li', {}, L('“Permissions” → “Contents”: “Read and write”. Başka izin gerekmez.')),
          h('li', {}, L('“Generate token” düğmesine bas ve github_pat_ ile başlayan metni kopyala; GitHub onu bir kez gösterir.')),
        ),
      );
      return h(
        'div',
        { className: 'modal ghsync-setup' },
        h('h4', {}, renew ? L('Erişim anahtarını yenile') : L('GitHub ile eşitlemeyi kur')),
        h(
          'ol',
          {},
          renew ? null : step(L('Notların için gizli bir depo aç'), link(L('Yeni depo sayfasını aç'), NEW_REPO), ' ', L('“Private” seçili olsun, kalanına dokunma. İkinci cihazını bağlıyorsan bu adımı atla; ilk cihazdaki depoyu kullan.')),
          tokenStep,
          step(L('Anahtarı buraya yapıştır'), token),
          renew ? null : step(L('Depoyu seç'), repo, picks),
        ),
        h('div', { className: 'desc ghsync-safe' }, hasGit ? L('Anahtar bu bilgisayarda işletim sisteminin şifrelemesiyle saklanır; kasaya yazılmaz ve yalnız api.github.com adresine gönderilir.') : L('Anahtar bu cihazda şifreli saklanır; kasaya yazılmaz ve yalnız api.github.com adresine gönderilir.')),
        error,
        h('div', { className: 'actions' }, cancel, ok),
      );
    },
    () => {},
  );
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

/** Ayarlar penceresinin "Eşitleme" bölümü: üstte GitHub, altta (masaüstünde) gelişmiş git yöntemi. */
export function syncSection(): HTMLElement[] {
  if (!available) return gitSection();
  const box = h('div', { className: 'sync-settings ghsync-settings' });
  const open = new Set<string>();
  /** Kasa git yöntemiyle eşitleniyor: GitHub bağlantısı önerilmez. */
  let gitInUse = false;

  const details = (key: string, title: string, ...body: HTMLElement[]) => {
    const el = h('details', { className: 'ghsync-list', open: open.has(key) }, h('summary', {}, title), ...body);
    el.ontoggle = () => (el.open ? open.add(key) : open.delete(key));
    return el;
  };

  function draw() {
    if (!box.isConnected && box.childElementCount) return void (redrawSection = null);
    const s = status;
    const off = running || !!s?.busy;
    const out: (HTMLElement | null)[] = [];
    if (!s?.connected) {
      const start = h('button', { className: 'primary ghsync-setup-btn', disabled: !s || gitInUse, onclick: () => setupDialog() }, L('Kur'));
      out.push(
        row(
          L('GitHub ile eşitleme'),
          gitInUse
            ? L('Bu kasa git ile eşitleniyor. Aynı kasada iki yöntem birden çalışamaz: önce “Gelişmiş: git” bölümünde uzak depo adresini boşaltıp kaydet.')
            : L('Notların, yalnız senin görebildiğin gizli bir GitHub deposu üzerinden bilgisayarınla telefonun arasında eşit tutulur. Ücretsizdir, git kurmak gerekmez.'),
          start,
        ),
      );
    } else {
      const cut = h('button', { className: 'ghsync-disconnect', disabled: off }, L('Bağlantıyı kes'));
      cut.onclick = async () => {
        const res = await api.githubDisconnect!().catch(failure);
        toast(res.message, res.ok ? 'info' : 'error');
        if (res.ok) last = null;
        await refresh();
        void refreshGit();
      };
      out.push(row(L('GitHub ile eşitleme'), link(s.repo ?? '', `https://github.com/${s.repo}`), cut));

      const shown = last ?? s.last;
      const now = h('button', { className: 'primary ghsync-now', disabled: off || !s.hasToken, onclick: () => void run(true) }, off ? L('Eşitleniyor…') : L('Şimdi eşitle'));
      const text = h('span', { className: 'ghsync-status' + (['error', 'ask'].includes(state()) ? ' bad' : ''), dataset: { outcome: shown?.outcome ?? '' } }, summary());
      const line = row(L('Durum'), text, now);
      if (s.progress) line.querySelector('.info')!.append(h('progress', { max: s.progress.total, value: s.progress.done }));
      out.push(line);
      if (shown && !shown.ok && shown.detail) out.push(details('detail', L('Ayrıntı'), h('pre', { className: 'sync-raw' }, shown.detail)));
      if (s.recent.length) {
        out.push(
          details('recent', L`Son çakışmalar (${s.recent.length}): iki sürüm de duruyor`, h('p', {}, L('Notun yanındaki “(çakışma …)” kopyasına bak, istediğini birleştir ve kopyayı sil.')), h('ul', {}, ...s.recent.map((c) => h('li', { title: c.copy }, c.copy)))),
        );
      }
      const skipped = shown?.skipped ?? [];
      if (skipped.length) {
        out.push(details('skipped', L`Eşitlenmeyen dosyalar (${skipped.length})`, h('ul', {}, ...skipped.slice(0, 200).map((x) => h('li', { title: x.path }, `${x.path} — ${skipReason(x.reason)}`)))));
      }

      const auto = h('input', { type: 'checkbox', className: 'switch ghsync-auto', checked: autoOn(), ariaLabel: L('Kendiliğinden eşitle') });
      auto.onchange = () => {
        localStorage.setItem(autoKey(), auto.checked ? '1' : '0');
        if (auto.checked) void run(false);
      };
      out.push(row(L('Kendiliğinden eşitle'), L('Uygulama açıkken: açılışta, uygulamaya dönünce, düzenlemeyi bırakınca ve birkaç dakikada bir.'), auto));

      const days = s.tokenExpires ? Math.ceil((Date.parse(s.tokenExpires) - Date.now()) / 86_400_000) : null;
      const expiry = !s.hasToken
        ? L('Bu cihazda erişim anahtarı yok. Anahtarı yeniden yapıştır.')
        : days == null
          ? L('Bu cihazda saklanıyor; kasaya yazılmaz.')
          : days <= 0 ? L('Süresi doldu. Yeni bir anahtar oluştur.') : L`Süresi ${new Date(s.tokenExpires!).toLocaleDateString(locale(), { dateStyle: 'medium' })} günü doluyor (${days} gün kaldı).`;
      const key = row(L('Erişim anahtarı'), h('span', { className: !s.hasToken || (days != null && days < 14) ? 'bad' : '' }, expiry), h('button', { className: 'link', onclick: () => void api.openExternal(TOKENS) }, L('GitHub’da yönet')), h('button', { className: 'ghsync-renew', disabled: off, onclick: () => setupDialog(true) }, L('Yenile@@anahtar')));
      out.push(key);
    }

    const active = box.contains(document.activeElement) ? [...(document.activeElement as HTMLElement).classList].find((c) => c.startsWith('ghsync-')) : null;
    box.replaceChildren(...out.filter((el): el is HTMLElement => !!el));
    if (active) box.querySelector<HTMLElement>('.' + active)?.focus();
    // Odağın durduğu düğme kalktıysa (ya da kapandıysa) Esc ve Tab çalışmayı sürdürsün.
    if (document.activeElement === document.body) box.closest('.modal')?.querySelector<HTMLElement>('.settings-nav button.active')?.focus();
    git.hidden = !!s?.connected || !s;
  }

  const git = h('details', { className: 'ghsync-git', hidden: true }, h('summary', {}, L('Gelişmiş: git ile eşitleme')));
  if (hasGit) git.append(...gitSection());
  redrawSection = draw;
  draw();
  void refresh();
  if (!hasGit) return [box];
  void gitRepoOpen().then(({ repo, remote }) => {
    if (repo) git.open = true;
    gitInUse = remote;
    draw();
  });
  return [box, git];
}
