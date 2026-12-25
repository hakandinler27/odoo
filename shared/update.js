// Otomatik güncellemenin saf mantığı: durum makinesi, hata iletileri, etiket/sürüm denetimi.
// Ana süreç (electron/updater.js), arayüz (src/update.ts) ve yayın betiği (scripts/check-tag.js) paylaşır.
import { L } from './i18n.js';

/** @typedef {'idle'|'checking'|'available'|'downloading'|'ready'|'none'|'error'} UpdateState */
/** @typedef {{ state: UpdateState, version?: string, percent?: number, message?: string }} UpdateStatus */

/** @type {UpdateStatus} */
export const IDLE = { state: 'idle' };

/** Denetimler arası süre ve açılıştan sonraki ilk denetimin gecikmesi (ms). */
export const CHECK_INTERVAL = 4 * 60 * 60 * 1000;
export const FIRST_CHECK_DELAY = 8000;

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Yayın etiketi package.json sürümüyle aynı mı ("v1.2.3" <-> "1.2.3").
 * Etiket "refs/tags/v1.2.3" biçiminde de gelebilir. Uymuyorsa nedenini döndürür.
 * @returns {{ ok: true, version: string } | { ok: false, error: string }}
 */
export function checkTag(tag, version) {
  const name = String(tag ?? '').trim().replace(/^refs\/tags\//, '');
  const ver = String(version ?? '').trim();
  if (!SEMVER.test(ver)) return { ok: false, error: `package.json sürümü geçersiz: "${ver}" (X.Y.Z olmalı)` }; // i18n-ignore: yayın betiğinin iletisi
  if (!name) return { ok: false, error: 'Etiket adı boş' }; // i18n-ignore
  if (name !== 'v' + ver) {
    return {
      ok: false,
      // i18n-ignore
      error: `Etiket "${name}" package.json sürümüyle ("${ver}") uyuşmuyor; beklenen etiket "v${ver}". Önce package.json içindeki version alanını güncelleyip işle, sonra etiketi yeniden at.`,
    };
  }
  return { ok: true, version: ver };
}

/** Kurulum dosyasının adı GitHub'ın değiştirmeyeceği türden mi (boşluk vb. nokta/tireye çevrilir, latest.yml bozulur). */
export const isSafeAssetName = (name) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(name));

/** Hata nesnesini kısa, kullanıcıya gösterilebilir tek satıra çevirir. */
export function errorMessage(err) {
  const raw = String((err && (err.message ?? err)) ?? '').trim();
  const code = String((err && err.code) ?? '');
  const text = code + ' ' + raw;
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|ERR_CONNECTION|ERR_TIMED_OUT|ERR_PROXY|ENOTFOUND|ECONNRE|ETIMEDOUT|EAI_AGAIN/i.test(text)) {
    return L('Sunucuya ulaşılamadı (internet bağlantısını denetle).');
  }
  if (/ERR_UPDATER_INVALID_SIGNATURE|not signed by the application owner/i.test(text)) {
    return L('İndirilen sürümün imzası doğrulanamadı.');
  }
  if (/sha512 checksum mismatch|ERR_CHECKSUM_MISMATCH/i.test(text)) return L('İndirilen dosya bozuk (sağlama uyuşmadı).');
  if (/\b404\b|ERR_UPDATER_(LATEST_VERSION_NOT_FOUND|NO_PUBLISHED_VERSIONS|CHANNEL_FILE_NOT_FOUND)|Unable to find latest|Cannot find latest|No published versions|Cannot find channel/i.test(text)) {
    return L('Yayınlanmış bir sürüm bulunamadı.');
  }
  if (/app-update\.yml|ENOENT/i.test(text)) return L('Bu kurulumda güncelleme bilgisi yok.');
  const first = raw.split('\n')[0].trim();
  return first ? (first.length > 160 ? first.slice(0, 159) + '…' : first) : L('Bilinmeyen hata');
}

const versionOf = (info) => (info && typeof info.version === 'string' ? info.version : undefined);

/**
 * electron-updater olaylarını duruma indirger.
 * İndirilmiş (ready) bir güncelleme sonraki denetimler ya da hatalarla unutulmaz.
 * @param {UpdateStatus} status
 * @param {{ type: string, info?: any, error?: any }} event
 * @returns {UpdateStatus}
 */
export function reduce(status, event) {
  if (status.state === 'ready' && event.type !== 'downloaded') return status;
  switch (event.type) {
    case 'checking':
      // Arka planda indirme sürerken yapılan denetim ilerlemeyi silmesin.
      return status.state === 'downloading' ? status : { state: 'checking' };
    case 'available':
      return status.state === 'downloading' ? status : { state: 'available', version: versionOf(event.info) };
    case 'not-available':
      return { state: 'none', version: versionOf(event.info) };
    case 'download-start':
      return { state: 'downloading', percent: 0, version: status.version };
    case 'progress': {
      const p = Number(event.info && event.info.percent);
      const percent = Number.isFinite(p) ? Math.min(100, Math.max(0, Math.round(p))) : 0;
      return { state: 'downloading', percent, version: status.version };
    }
    case 'downloaded':
      return { state: 'ready', version: versionOf(event.info) ?? status.version };
    case 'error':
      return { state: 'error', message: errorMessage(event.error) };
    default:
      return status;
  }
}

/** Durumun arayüzde gösterilecek tek satırlık metni. */
export function describe(status) {
  const v = status.version ? ' ' + status.version : '';
  switch (status.state) {
    case 'checking':
      return L('Denetleniyor…');
    case 'available':
      return L`Yeni sürüm${v} var.`;
    case 'downloading':
      return L`Sürüm${v} indiriliyor… %${status.percent ?? 0}`;
    case 'ready':
      return L`Sürüm${v} indirildi; yeniden başlatınca kurulur.`;
    case 'none':
      return L('Onedaisy Note güncel.');
    case 'error':
      return L`Denetlenemedi: ${status.message || L('Bilinmeyen hata')}`;
    default:
      return '';
  }
}
