// GitHub eşitlemesinin sonuç iletileri (arayüz dilinde).
import { L, locale } from '../i18n.js';

/** Kendiliğinden yeniden denemenin anlamlı olduğu sonuçlar (ötekiler kullanıcının bir şey yapmasını bekler). */
export const TRANSIENT = new Set(['offline', 'server', 'rate', 'retry', 'busy', 'empty', 'moved']);

const errors = () => ({
  auth: L('GitHub erişim anahtarını kabul etmedi: süresi dolmuş ya da iptal edilmiş olabilir. Yeni bir anahtar oluşturup yapıştır.'),
  'no-token': L('Bu cihazda erişim anahtarı yok. Anahtarı yeniden yapıştır.'),
  forbidden: L('Anahtarın bu depoya yazma izni yok. Anahtarın ayarında “Contents” iznini “Read and write” yap.'),
  'not-found': L('Depo bulunamadı. Adı denetle ve anahtarı oluştururken bu depoyu seçtiğinden emin ol.'),
  'no-branch': L('Deponun ana dalı bulunamadı. Bağlantıyı kesip yeniden bağlan.'),
  renamed: L('Depo taşınmış ya da adı değişmiş. Bağlantıyı kesip yeni adla yeniden bağlan.'),
  public: L('Bu depo herkese açık: notlarını internetteki herkes okuyabilirdi. Hiçbir şey gönderilmedi. GitHub’da depoyu gizli (private) yap ya da gizli yeni bir depo aç.'),
  archived: L('Bu depo arşivlenmiş; yazılamıyor.'),
  protected: L('Depodaki bir kural kaydı reddetti (korumalı dal). Depo ayarlarından kuralı kaldır.'),
  offline: L('GitHub’a ulaşılamadı (çevrimdışı olabilirsin). Değişikliklerin bu cihazda duruyor; bağlantı gelince yeniden denenir.'),
  server: L('GitHub şu anda yanıt vermiyor; biraz sonra yeniden denenir.'),
  empty: L('Depo henüz hazır değil; biraz sonra yeniden dene.'),
  retry: L('Notlar eşitleme sırasında değişti; biraz sonra yeniden denenir.'),
  moved: L('Notlar eşitleme sırasında değişti; biraz sonra yeniden denenir.'),
  'no-vault': L('Kasa klasörü yerinde değil; hiçbir şey eşitlenmedi.'),
  'no-storage': L('Bu bilgisayarda anahtarı şifreli saklama olanağı yok; açık metin olarak saklanmayacağı için bağlanılamıyor.'),
  'other-method': L('Bu kasa git ile eşitleniyor. Aynı kasada iki yöntem birden çalışamaz: önce “Gelişmiş: git” bölümünde uzak depo adresini boşaltıp kaydet.'),
  'not-connected': L('Bu kasa GitHub’a bağlı değil.'),
  busy: L('Başka bir eşitleme sürüyor.'),
  local: L('Kasadaki bir dosya okunamadı ya da yazılamadı.'),
  rejected: L('GitHub isteği reddetti.'),
  error: L('Eşitleme tamamlanamadı.'),
});

/**
 * @param {{ outcome: string, pulled?: number, pushed?: number, conflicts?: unknown[], skipped?: unknown[], confirm?: { here: string[], there: string[] } | null, retryAt?: number | null }} r
 */
export function describeSync(r) {
  if (r.outcome === 'connected') return L('Bağlandı.');
  if (r.outcome === 'disconnected') return L('Bağlantı kesildi. Notların bu cihazda ve GitHub’da olduğu gibi duruyor.');
  if (r.outcome === 'confirm') return L`Eşitleme çok sayıda dosyayı silecek (${(r.confirm?.here.length ?? 0) + (r.confirm?.there.length ?? 0)}). Onayın bekleniyor; henüz hiçbir şey silinmedi.`;
  if (r.outcome === 'up-to-date' || r.outcome === 'synced') {
    const bits = [];
    if (r.pulled) bits.push(L`${r.pulled} dosya alındı`);
    if (r.pushed) bits.push(L`${r.pushed} dosya gönderildi`);
    const text = bits.length ? L`Eşitlendi: ${bits.join(', ')}.` : L('Her şey güncel.');
    return text + (r.conflicts?.length ? ' ' + L`${r.conflicts.length} dosya iki cihazda da değişmişti: iki sürüm de saklandı.` : '');
  }
  if (r.outcome === 'rate') {
    if (!r.retryAt) return L('GitHub istek sınırına ulaşıldı; biraz sonra kaldığı yerden sürer.');
    return L`GitHub istek sınırına ulaşıldı; ${new Date(r.retryAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })} sularında kaldığı yerden sürer.`;
  }
  const all = errors();
  return all[r.outcome] ?? all.error;
}
