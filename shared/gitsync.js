// Git ile eşitleme: saf yardımcılar (adres doğrulama, durum ayrıştırma, iletiler, çakışma adları).
// Git'i çalıştıran kod electron/gitsync.js içindedir.
import { L } from './i18n.js';

/** `init` sırasında yazılan .gitignore (kasada hiç yoksa). .defter/ altındaki eklentiler, parçacıklar ve JSON'lar izlenir. */
export const DEFAULT_GITIGNORE = [
  '# Defter: eşitlenmeyen dosyalar', // i18n-ignore (dosyaya yazılır)
  '.defter/history/',
  '.defter/sync/',
  '.trash/',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '',
].join('\n');

const two = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/**
 * Uzak depo adresini doğrular. Yalnız https://, ssh:// ve `git@sunucu:yol` biçimi kabul edilir;
 * git'e seçenek ya da komut olarak geçebilecek her şey reddedilir.
 * @param {unknown} input
 * @param {{allowLocal?: boolean}} [opts] allowLocal: yerel klasör / file:// (yalnız testler için)
 * @returns {{ok: true, url: string} | {ok: false, error: string}}
 */
export function validateRemoteUrl(input, { allowLocal = false } = {}) {
  const bad = (error) => ({ ok: false, error });
  if (typeof input !== 'string') return bad(L('Adres metin olmalı.'));
  const url = input.trim();
  if (!url) return bad(L('Adres boş olamaz.'));
  if (url.length > 2000) return bad(L('Adres çok uzun.'));
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return bad(L('Adres boşluk ya da denetim karakteri içeremez.'));
  if (url.startsWith('-')) return bad(L('Adres “-” ile başlayamaz.'));
  // "ext::komut" gibi taşıyıcı yardımcıları ve seçenek kaçırma girişimleri.
  if (url.includes('::') || /--upload-pack|--receive-pack|--exec/i.test(url)) return bad(L('Bu adres biçimi desteklenmiyor.'));

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1].toLowerCase();
  if (scheme === 'https' || scheme === 'ssh') {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return bad(L('Adres çözümlenemedi.'));
    }
    const host = decodeURIComponent(parsed.hostname);
    const user = decodeURIComponent(parsed.username);
    if (!host || host.startsWith('-') || user.startsWith('-')) return bad(L('Geçersiz sunucu adı.'));
    if (parsed.password) return bad(L('Parola ya da erişim anahtarını adrese yazma; kimlik doğrulamayı git’in kendi ayarlarıyla yap.'));
    if (parsed.pathname.length < 2) return bad(L('Adreste depo yolu eksik.'));
    return { ok: true, url };
  }
  if (scheme === 'file' && allowLocal) return { ok: true, url };
  if (scheme) return bad(L('Yalnız https://, ssh:// ya da git@sunucu:yol biçimindeki adresler kullanılabilir.'));

  // scp benzeri: kullanıcı@sunucu:yol
  if (/^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^:]+$/.test(url) && !/:-/.test(url)) return { ok: true, url };
  if (allowLocal && (/^\//.test(url) || /^[A-Za-z]:[\\/]/.test(url))) return { ok: true, url };
  return bad(L('Yalnız https://, ssh:// ya da git@sunucu:yol biçimindeki adresler kullanılabilir.'));
}

/** Gösterim için: adrese gömülü parola/anahtar varsa gizler. */
export function maskRemoteUrl(url) {
  return String(url ?? '').replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/@:]*):[^/@]*@/i, '$1$2:***@');
}

const CONFLICT_KINDS = {
  UU: 'both-modified',
  AA: 'both-added',
  DU: 'deleted-by-us',
  UD: 'deleted-by-them',
  AU: 'added-by-us',
  UA: 'added-by-them',
  DD: 'both-deleted',
};

/**
 * `git status --porcelain=v2 --branch -z` çıktısını ayrıştırır.
 * @param {string} out
 * @returns {{branch: string | null, detached: boolean, unborn: boolean, upstream: string | null,
 *   ahead: number | null, behind: number | null,
 *   files: {path: string, code: string, from?: string}[], conflicts: {path: string, kind: string}[]}}
 */
export function parseStatus(out) {
  const res = { branch: null, detached: false, unborn: false, upstream: null, ahead: null, behind: null, files: [], conflicts: [] };
  const parts = String(out ?? '').split('\0');
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    if (rec.startsWith('# ')) {
      const [, key, ...rest] = rec.split(' ');
      const value = rest.join(' ');
      if (key === 'branch.oid') res.unborn = value === '(initial)';
      else if (key === 'branch.head') {
        res.detached = value === '(detached)';
        res.branch = res.detached ? null : value;
      } else if (key === 'branch.upstream') res.upstream = value;
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) [res.ahead, res.behind] = [Number(m[1]), Number(m[2])];
      }
      continue;
    }
    const type = rec[0];
    // Alan sayıları sabittir; yol boşluk içerebildiği için en sondaki alan olarak alınır.
    const field = (n) => rec.split(' ').slice(n).join(' ');
    if (type === '1') res.files.push({ path: field(8), code: rec.slice(2, 4) });
    else if (type === '2') res.files.push({ path: field(9), code: rec.slice(2, 4), from: parts[++i] });
    else if (type === 'u') {
      const code = rec.slice(2, 4);
      res.files.push({ path: field(10), code });
      res.conflicts.push({ path: field(10), kind: CONFLICT_KINDS[code] ?? 'other' });
    } else if (type === '?') res.files.push({ path: rec.slice(2), code: '??' });
  }
  return res;
}

/** Otomatik kayıt iletisi: "Onedaisy Note: 2026-12-21 14:32 (3 dosya)". Depoda saklandığı için her dilde aynıdır. */
export function commitMessage(count, now = new Date()) {
  return `Onedaisy Note: ${day(now)} ${two(now.getHours())}:${two(now.getMinutes())} (${count} dosya)`;
}

/**
 * "İkisini de tut": uzaktaki sürümün yazılacağı komşu dosya adı.
 * `Klasör/Ad.md` -> `Klasör/Ad (çakışma 2026-12-21).md`; ad doluysa sonuna 2, 3… eklenir.
 * @param {string} rel kasaya göre yol (/ ile)
 * @param {(candidate: string) => boolean} [taken]
 */
export function conflictCopyName(rel, now = new Date(), taken = () => false) {
  const slash = rel.lastIndexOf('/');
  const dir = rel.slice(0, slash + 1);
  const base = rel.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  for (let i = 1; ; i++) {
    // i18n-ignore: dosya adı her dilde aynıdır.
    const candidate = `${dir}${stem} (çakışma ${day(now)}${i > 1 ? ' ' + i : ''})${ext}`;
    if (!taken(candidate)) return candidate;
  }
}

const ERRORS = [
  ['auth', /Authentication failed|could not read Username|could not read Password|terminal prompts disabled|Permission denied \(|Invalid username or (password|token)|HTTP Basic: Access denied|The requested URL returned error: 40[13]|Host key verification failed|Password authentication is not supported/i],
  ['not-found', /Repository not found|does not appear to be a git repository|The requested URL returned error: 404|repository '.*' not found|No such device or address.*remote/i],
  ['offline', /Could not resolve host|Failed to connect to|Connection timed out|Network is unreachable|Connection refused|Temporary failure in name resolution|Could not resolve hostname|Operation timed out|No route to host|unable to access .*(resolve|connect|timed out)|early EOF|The remote end hung up unexpectedly|SSL connection|TLS/i],
  ['rejected', /\[rejected\]|non-fast-forward|fetch first|Updates were rejected/i],
  ['overwrite', /would be overwritten by (merge|checkout)|untracked working tree files would be overwritten/i],
  ['locked', /index\.lock|Unable to create .*\.lock/i],
  ['unrelated', /refusing to merge unrelated histories/i],
  ['protected', /protected branch|pre-receive hook declined|remote rejected/i],
];

/**
 * Git'in hata çıktısını bir türe indirger.
 * @returns {'auth' | 'not-found' | 'offline' | 'rejected' | 'overwrite' | 'locked' | 'unrelated' | 'protected' | 'timeout' | 'error'}
 */
export function classifyGitError(stderr, { timedOut = false } = {}) {
  if (timedOut) return 'timeout';
  const text = String(stderr ?? '');
  for (const [kind, re] of ERRORS) if (re.test(text)) return kind;
  return 'error';
}

const errorTexts = () => ({
  auth: L('Kimlik doğrulanamadı. Git’in bu depoya erişimi yok: kimlik yöneticisini ya da SSH anahtarını uygulamanın dışında ayarla.'),
  'not-found': L('Uzak depo bulunamadı. Adresi ve erişim iznini denetle.'),
  offline: L('Sunucuya ulaşılamadı (çevrimdışı olabilirsin). Değişiklikler yerelde kaydedildi; sonra yeniden dene.'),
  timeout: L('Git zamanında yanıt vermedi (bağlantı yavaş olabilir ya da kimlik bilgisi bekleniyor olabilir).'),
  rejected: L('Uzak depo bu arada değişti; gönderilemedi. Yeniden eşitle.'),
  overwrite: L('Uzaktaki değişiklik, izlenmeyen yerel bir dosyanın üzerine yazacaktı; birleştirme yapılmadı.'),
  locked: L('Depo başka bir git işlemi tarafından kilitlenmiş. Biraz sonra yeniden dene.'),
  unrelated: L('Yerel ve uzak deponun ortak geçmişi yok.'),
  protected: L('Uzak depo gönderimi reddetti (korumalı dal ya da sunucu kuralı).'),
  error: L('Git hata verdi.'),
});

/** Ham git çıktısını ayrıntı kutusu için kısaltır (boş satırlar ve "hint:" satırları atılır). */
export function shortenStderr(text, max = 1200) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !/^hint:/i.test(l));
  const out = lines.join('\n');
  return out.length > max ? out.slice(0, max) + '…' : out;
}

/**
 * Eşitleme sonucunu arayüz dilinde okunur bir cümleye çevirir.
 * @param {{outcome: string, committed?: number, pushed?: number, pulled?: number, files?: string[],
 *   conflicts?: unknown[], error?: string, merging?: boolean}} r
 */
export function describeResult(r) {
  const committed = r.committed ? ' ' + L`${r.committed} dosya yerelde kaydedildi.` : '';
  const errors = errorTexts();
  switch (r.outcome) {
    case 'up-to-date':
      return L('Her şey güncel.');
    case 'synced': {
      const bits = [];
      if (r.pulled) bits.push(r.files?.length ? L`${r.pulled} kayıt alındı (${r.files.length} dosya güncellendi)` : L`${r.pulled} kayıt alındı`);
      if (r.pushed) bits.push(L`${r.pushed} kayıt gönderildi`);
      return bits.length ? L`Eşitlendi: ${bits.join(', ')}.` : L('Eşitlendi.');
    }
    case 'conflict':
      return L`Çakışma: ${r.conflicts?.length ?? 0} dosya iki tarafta da değişmiş. Hiçbir şey birleştirilmedi; seçimini bekliyor.`;
    case 'aborted':
      return L('Birleştirme iptal edildi; kasa önceki durumunda.');
    case 'no-remote':
      return L('Uzak depo adresi ayarlanmamış.') + committed;
    case 'no-git':
      return L('Git kurulu değil. git-scm.com adresinden kurabilirsin.');
    case 'no-repo':
      return L('Bu kasa henüz bir git deposu değil.');
    case 'other-method':
      return L('Bu kasa GitHub hesabınla eşitleniyor; git ile eşitleme bu sırada kapalı.');
    case 'busy':
      return L('Başka bir eşitleme sürüyor.');
    case 'detached':
      return L('Depo bir dalda değil (ayrık HEAD). Uygulamanın dışında bir dala geç.');
    case 'rebase':
      return L('Depoda yarım kalmış bir rebase var. Uygulamanın dışında tamamla ya da iptal et.');
    case 'invalid':
      return r.error || L('Geçersiz adres.');
    default:
      if (r.outcome === 'error' && r.merging) return L('Birleştirme geri alınamadı; depo birleştirme durumunda kaldı.');
      return (errors[r.outcome] ?? errors.error) + (r.outcome === 'offline' || r.outcome === 'auth' || r.outcome === 'timeout' ? committed : '');
  }
}

/** Çakışma türünün kısa açıklaması. */
export function conflictKindLabel(kind) {
  return (
    {
      'both-modified': L('iki tarafta da değişti'),
      'both-added': L('iki tarafta da eklendi'),
      'deleted-by-us': L('bende silindi, uzakta değişti'),
      'deleted-by-them': L('uzakta silindi, bende değişti'),
      'added-by-us': L('bende eklendi (taşıma çakışması)'),
      'added-by-them': L('uzakta eklendi (taşıma çakışması)'),
      'both-deleted': L('iki tarafta da silindi/taşındı'),
    }[kind] ?? L('çakışıyor')
  );
}
