// Ağ adresi denetimi: web sayfası kaydedici yalnız herkese açık internet adreslerine bağlanır. Yerel ağdaki,
// bu bilgisayardaki ve özel amaçlı adresler (yönlendirme ya da DNS yanıtı üzerinden bile) reddedilir.

import { L } from './i18n.js';

/** "1.2.3.4" -> [1,2,3,4]; yalnız düz dört parçalı yazım (URL ayrıştırıcı onaltılık/sekizlik yazımı zaten buna çevirir). */
export function parseIPv4(text) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  const parts = m?.slice(1).map(Number);
  return parts?.every((n) => n < 256) ? parts : null;
}

/** IPv6 metni -> 8 adet 16 bitlik sayı; geçersizse null. Bölge kimliği (%eth0) atılır. */
export function parseIPv6(text) {
  let s = String(text).replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  if (!s.includes(':')) return null;
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const v4 = parseIPv4(tail[2]);
    if (!v4) return null;
    s = tail[1] + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const read = (h) => (h ? h.split(':') : []);
  const head = read(halves[0]);
  const rest = halves.length === 2 ? read(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  return all.every((g) => /^[\da-f]{1,4}$/.test(g)) ? all.map((g) => parseInt(g, 16)) : null;
}

/** IANA özel amaçlı IPv4 blokları: [taban, önek uzunluğu]. */
const BLOCKED4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [toInt(parseIPv4(base)), bits]);
function toInt(p) {
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}
const public4 = (p) => !BLOCKED4.some(([base, bits]) => toInt(p) >>> (32 - bits) === base >>> (32 - bits));

/** Adres herkese açık (genel yönlendirilebilir) bir tekil adres mi? Tanınmayan yazım güvenli tarafta kalır: false. */
export function isPublicAddress(address) {
  const v4 = parseIPv4(address);
  if (v4) return public4(v4);
  const v6 = parseIPv6(address);
  if (!v6) return false;
  const low4 = [v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255];
  const zero = (from, to) => v6.slice(from, to).every((g) => g === 0);
  if (zero(0, 5) && v6[5] === 0xffff) return public4(low4); // ::ffff:a.b.c.d
  if (v6[0] === 0x64 && v6[1] === 0xff9b && zero(2, 6)) return public4(low4); // NAT64
  if ((v6[0] & 0xe000) !== 0x2000) return false; // yalnız 2000::/3 geneldir
  if (v6[0] === 0x2002) return public4([v6[1] >> 8, v6[1] & 255, v6[2] >> 8, v6[2] & 255]); // 6to4
  if (v6[0] === 0x2001 && v6[1] < 0x200) return false; // Teredo, ORCHID, kıyaslama…
  if (v6[0] === 0x2001 && v6[1] === 0xdb8) return false; // belgeleme
  if (v6[0] === 0x3fff && v6[1] < 0x1000) return false;
  return true;
}

/**
 * Kullanıcının ya da bir bağlantının verdiği adresi denetler: yalnız http/https, gömülü kimlik bilgisi yok.
 * @returns {{ url: URL } | { error: string }}
 */
export function checkWebUrl(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { error: L('Bir adres yaz.') };
  if (raw.length > 4000) return { error: L('Adres çok uzun.') };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { error: L('Geçerli bir web adresi değil.') };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: L('Yalnız http ve https adresleri desteklenir.') };
  if (url.username || url.password) return { error: L('Kullanıcı adı ya da parola içeren adresler desteklenmez.') };
  if (!url.hostname) return { error: L('Geçerli bir web adresi değil.') };
  return { url };
}

/** "ornek.com/yazi" gibi şemasız yazımı tamamlar. */
export function completeUrl(text) {
  const s = String(text ?? '').trim();
  return /^[a-z][a-z\d+.-]*:/i.test(s) && !/^[\w.-]+\.[a-z]{2,}:\d+(?:\/|$)/i.test(s) ? s : /^(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?::\d{1,5})?(?:[/?#]|$)/u.test(s) ? 'https://' + s : s;
}
