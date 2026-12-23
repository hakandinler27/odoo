// `> [!tür] Başlık` biçimindeki bilgi kutuları (callout) için ortak tanımlar.
import { L } from './i18n';

/** Başlıksız kutuda görünen ad dosyada durmaz; arayüz dilini izler. */
const KINDS: Record<string, [color: string, title: string]> = {
  note: ['blue', L('Not')],
  info: ['blue', L('Bilgi')],
  todo: ['blue', L('Yapılacak')],
  abstract: ['teal', L('Özet@@abstract')],
  summary: ['teal', L('Özet')],
  tldr: ['teal', L('Özet@@tldr')],
  tip: ['teal', L('İpucu')],
  hint: ['teal', L('İpucu@@hint')],
  important: ['teal', L('Önemli')],
  success: ['green', L('Başarılı@@success')],
  check: ['green', L('Tamam@@check')],
  done: ['green', L('Tamam@@done')],
  question: ['yellow', L('Soru')],
  help: ['yellow', L('Yardım')],
  faq: ['yellow', L('SSS')],
  warning: ['orange', L('Uyarı')],
  caution: ['orange', L('Dikkat')],
  attention: ['orange', L('Dikkat@@attention')],
  failure: ['red', L('Başarısız@@failure')],
  fail: ['red', L('Başarısız@@fail')],
  missing: ['red', L('Eksik')],
  danger: ['red', L('Tehlike')],
  error: ['red', L('Hata')],
  bug: ['red', L('Hata@@bug')],
  example: ['purple', L('Örnek')],
  quote: ['gray', L('Alıntı')],
  cite: ['gray', L('Alıntı@@cite')],
  // PDF vurguları (shared/pdfnotes.js); türün adı dosyada durur
  'vurgu-sarı': ['yellow', L('Vurgu')], // i18n-ignore
  'vurgu-yeşil': ['green', L('Vurgu')], // i18n-ignore
  'vurgu-mavi': ['blue', L('Vurgu')], // i18n-ignore
  'vurgu-kırmızı': ['red', L('Vurgu')], // i18n-ignore
};

/** Kutunun ilk satırı: "[!tür]", isteğe bağlı katlama işareti (+/-) ve başlık. */
export const CALLOUT_RE = /^\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*(.*)$/u;

export function calloutKind(type: string): { color: string; title: string } {
  const [color, title] = KINDS[type.toLowerCase()] ?? ['blue', type.charAt(0).toUpperCase() + type.slice(1)];
  return { color, title };
}
