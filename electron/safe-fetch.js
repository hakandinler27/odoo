// Herkese açık web adreslerinden sınırlı indirme (web sayfası kaydetme). Yalnız http/https; çerez, kimlik bilgisi ve
// Referer gönderilmez. Adres her adımda (yönlendirmeler dahil) denetlenir ve bağlantı, DNS yanıtı denetlenen
// IP'ye kurulur: ad ikinci kez çözülmediği için DNS yeniden bağlama ile yerel ağa ulaşılamaz.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { L, lang } from '../shared/i18n.js';
import { checkWebUrl, isPublicAddress } from '../shared/netaddr.js';

const MB = 1024 * 1024;
const blocked = () => L('Bu adres yerel ağda ya da bu bilgisayarda; güvenlik nedeniyle açılmaz.');
export class FetchError extends Error {}

/**
 * @param {string} address
 * @param {object} [opts]
 * @param {number} [opts.maxBytes] açılmış (sıkıştırması çözülmüş) gövdenin üst sınırı
 * @param {number} [opts.timeout] yönlendirmeler dahil toplam süre (ms)
 * @param {number} [opts.redirects]
 * @param {string} [opts.accept]
 * @param {(type: string) => boolean} [opts.acceptType] gövde indirilmeden önce içerik türü denetimi
 * @param {AbortSignal} [opts.signal]
 * @param {string | null} [opts.allowHost] YALNIZ SINAMA: denetimden muaf tek "ip:port" (electron/main.js'e bakın)
 * @param {typeof dns.lookup} [opts.lookup] YALNIZ SINAMA: ad çözümleyici
 * @returns {Promise<{ url: string, type: string, charset: string, bytes: Buffer }>}
 */
export async function safeFetch(address, { maxBytes = 10 * MB, timeout = 20_000, redirects = 5, accept = '*/*', acceptType, signal, allowHost = null, lookup = dns.lookup } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new FetchError(L('Sunucu zamanında yanıt vermedi.'))), timeout);
  const cancel = () => ctrl.abort(new FetchError(L('İptal edildi.')));
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    let url = address;
    for (let hop = 0; ; hop++) {
      const checked = checkWebUrl(url);
      if (!checked.url) throw new FetchError(checked.error);
      const res = await request(checked.url, { maxBytes, accept, acceptType, signal: ctrl.signal, allowHost, lookup });
      if (!res.location) return res;
      if (hop >= redirects) throw new FetchError(L('Çok fazla yönlendirme var.'));
      try {
        url = new URL(res.location, checked.url).href;
      } catch {
        throw new FetchError(L('Sunucu geçersiz bir adrese yönlendirdi.'));
      }
    }
  } catch (err) {
    if (ctrl.signal.aborted && ctrl.signal.reason instanceof FetchError) throw ctrl.signal.reason;
    throw err instanceof FetchError ? err : new FetchError(explain(err));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function explain(err) {
  const code = String(err?.code ?? '');
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return L('Site bulunamadı (ad çözülemedi). İnternet bağlantını ve adresi denetle.');
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|ETIMEDOUT/.test(code)) return L('Siteye bağlanılamadı.');
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(code)) return L('Sitenin güvenlik sertifikası doğrulanamadı.');
  return L`Sayfa alınamadı (${code || String(err?.message ?? err).slice(0, 120)}).`;
}

function request(url, { maxBytes, accept, acceptType, signal, allowHost, lookup }) {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    const allowed = (ip) => isPublicAddress(ip) || (allowHost != null && allowHost === `${ip}:${port}`);
    // IP yazılmışsa Node adı çözmez; denetim burada yapılır.
    if (net.isIP(host) && !allowed(host)) return reject(new FetchError(blocked()));
    const guardedLookup = (name, options, cb) =>
      lookup(name, { ...options, all: true, verbatim: true }, (err, list) => {
        if (err) return cb(err);
        // Yanıtlardan biri bile yerelse ad reddedilir.
        if (!list.length || list.some((a) => !allowed(a.address))) return cb(new FetchError(blocked()));
        if (options.all) cb(null, list);
        else cb(null, list[0].address, list[0].family);
      });
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: guardedLookup,
        signal,
        maxHeaderSize: 64 * 1024,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Onedaisy Note)', accept, 'accept-language': lang() === 'en' ? 'en,tr;q=0.8' : 'tr,en;q=0.8', 'accept-encoding': 'gzip, deflate, br' },
      },
      (res) => {
        const fail = (err) => (req.destroy(), reject(err));
        // Son güvence: gerçekten bağlanılan uç da denetlenir.
        if (!allowed(String(res.socket?.remoteAddress ?? ''))) return fail(new FetchError(blocked()));
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          req.destroy();
          return resolve({ location: res.headers.location });
        }
        if (status < 200 || status >= 300) {
          return fail(new FetchError(status === 404 || status === 410 ? L('Sayfa bulunamadı (404).') : status === 401 || status === 403 ? L`Site erişime izin vermedi (${status}); sayfa oturum açmayı gerektiriyor olabilir.` : L`Site hata döndürdü (${status}).`));
        }
        const header = String(res.headers['content-type'] ?? '');
        const type = header.split(';')[0].trim().toLowerCase();
        if (acceptType && !acceptType(type)) return fail(new FetchError(type ? L`Bu adres bir web sayfası değil (${type}).` : L('Bu adres bir web sayfası değil (türü bilinmiyor).')));
        if (Number(res.headers['content-length']) > maxBytes) return fail(new FetchError(L`İçerik çok büyük (en çok ${Math.round(maxBytes / MB)} MB).`));
        const coding = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
        const decoder = coding === 'gzip' || coding === 'x-gzip' ? zlib.createGunzip() : coding === 'br' ? zlib.createBrotliDecompress() : coding === 'deflate' ? zlib.createInflate() : null;
        if (!decoder && coding && coding !== 'identity') return fail(new FetchError(L('Site desteklenmeyen bir sıkıştırma kullanıyor.')));
        const body = decoder ? res.pipe(decoder) : res;
        const chunks = [];
        let size = 0;
        body.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            decoder?.destroy();
            return fail(new FetchError(L`İçerik çok büyük (en çok ${Math.round(maxBytes / MB)} MB).`));
          }
          chunks.push(chunk);
        });
        body.on('end', () => resolve({ url: url.href, type, charset: /charset\s*=\s*["']?([\w.:-]+)/i.exec(header)?.[1] ?? '', bytes: Buffer.concat(chunks) }));
        body.on('error', reject);
        res.on('error', reject);
        res.on('aborted', () => reject(Object.assign(new Error('kesildi'), { code: 'ECONNRESET' })));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Bayt dizisini üstbilgi, BOM ya da <meta charset> bilgisine göre metne çevirir. */
export function decodeHtml(bytes, charset = '') {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb ? 'utf-8' : bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
  const label = bom || charset || /<meta[^>]{0,200}charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] || 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
