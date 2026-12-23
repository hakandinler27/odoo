// GitHub eşitlemesi: hangi yollar eşitlenir, hangileri güvenli değildir (saf işlevler).
import { L } from '../i18n.js';

/** Eşitlemenin kasadaki kendi klasörü (kimlik işareti ve geçici dosyalar); hiçbir zaman eşitlenmez. */
export const SYNC_DIR = '.defter/sync';

const JUNK = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

/**
 * İki yöne de kapalı yollar: ne gönderilir, ne alınır, ne silinir. Git eşitlemesinin .gitignore'unun
 * (shared/gitsync.js: DEFAULT_GITIGNORE) dışarıda bıraktıkları ile uygulamanın geçici dosyaları.
 */
export function isExcluded(path) {
  const parts = path.toLowerCase().split('/');
  const name = parts.at(-1);
  return (
    parts.includes('.git') ||
    parts.includes('node_modules') ||
    parts[0] === '.trash' ||
    (parts[0] === '.defter' && (parts[1] === 'history' || parts[1] === 'sync' || (parts.length === 2 && name.endsWith('.tmp')))) ||
    JUNK.has(name) ||
    (name.startsWith('.') && name.endsWith('.defter-yeni'))
  );
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;
const bytes = (s) => new TextEncoder().encode(s).length;

/**
 * Yol Windows'ta da Android'de de kasanın içinde kalan geçerli bir ad mı? Uzaktan gelen adlar yazılmadan,
 * yereldekiler gönderilmeden önce denetlenir (gönderilse öteki cihaz yazamazdı).
 * @returns {string | null} sorun ('unsafe' | 'name') ya da null
 */
export function pathProblem(path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\')) return 'unsafe';
  if (bytes(path) > 1000) return 'name';
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..') return 'unsafe';
    // Windows sondaki nokta ve boşlukları, HFS+ görünmez karakterleri atar: ".git ." de ".git"tir. git~1: kısa (8.3) ad.
    const bare = part.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/[. ]+$/, '');
    if (/^(\.git|git~\d+)$/i.test(bare)) return 'unsafe';
    // eslint-disable-next-line no-control-regex
    if (/[<>:"|?*\u0000-\u001f\u007f]/.test(part) || /[. ]$/.test(part) || RESERVED.test(part) || bytes(part) > 240) return 'name';
  }
  return null;
}

/** Yalnız büyük/küçük harfi (ya da birleşik yazımı) farklı olan yollar aynı anahtarı alır. */
export const caseKey = (path) => path.normalize('NFC').toLowerCase();

/** Atlanan yolun nedeni, arayüz dilinde. */
export function skipReason(reason) {
  return (
    {
      unsafe: L('güvenli olmayan yol'),
      name: L('ad Windows ya da Android’de geçersiz'),
      case: L('aynı adın yalnız büyük/küçük harfi farklı bir eşi var ya da aynı adda klasör var'),
      link: L('sembolik bağlantı ya da alt modül'),
      size: L('dosya çok büyük'),
      refused: L('GitHub dosyayı kabul etmedi'),
    }[reason] ?? reason
  );
}

/** Tek bir .gitignore deseni → düzenli ifade. */
function patternToRegExp(pattern) {
  let body = pattern;
  const anchored = body.replace(/\/$/, '').includes('/');
  body = body.replace(/^\//, '').replace(/\/$/, '');
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '*' && body[i + 1] === '*') {
      if (body[i + 2] === '/' && (i === 0 || body[i - 1] === '/')) (out += '(?:.*/)?'), (i += 2);
      else (out += '.*'), i++;
    } else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else if (ch === '[') {
      const end = body.indexOf(']', i + 2);
      if (end < 0) out += '\\[';
      else (out += '[' + body.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'), (i = end);
    } else {
      if (ch === '\\' && i + 1 < body.length) i++;
      out += body[i].replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    }
  }
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${out}$`);
}

/**
 * Kasa kökündeki .gitignore'un süzgeci. Git'teki gibi yalnız henüz eşitlenmemiş yerel dosyalara uygulanır.
 * @param {string} text
 * @returns {(path: string) => boolean}
 */
export function parseGitignore(text) {
  const rules = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    if (!line || line === '/') continue;
    try {
      rules.push({ negate, dirOnly: line.endsWith('/'), re: patternToRegExp(line) });
    } catch {
      // Çözümlenemeyen desen yok sayılır.
    }
  }
  const test = (path, isDir) => {
    let hit = false;
    for (const r of rules) if ((isDir || !r.dirOnly) && r.re.test(path)) hit = !r.negate;
    return hit;
  };
  return (path) => {
    // Üst klasör dışarıdaysa içindeki dosya geri alınamaz (git de öyle davranır).
    for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) if (test(path.slice(0, i), true)) return true;
    return test(path, false);
  };
}
