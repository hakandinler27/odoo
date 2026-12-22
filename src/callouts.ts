// `> [!tür] Başlık` biçimindeki bilgi kutuları (callout) için ortak tanımlar.

const KINDS: Record<string, [color: string, title: string]> = {
  note: ['blue', 'Not'],
  info: ['blue', 'Bilgi'],
  todo: ['blue', 'Yapılacak'],
  abstract: ['teal', 'Özet'],
  summary: ['teal', 'Özet'],
  tldr: ['teal', 'Özet'],
  tip: ['teal', 'İpucu'],
  hint: ['teal', 'İpucu'],
  important: ['teal', 'Önemli'],
  success: ['green', 'Başarılı'],
  check: ['green', 'Tamam'],
  done: ['green', 'Tamam'],
  question: ['yellow', 'Soru'],
  help: ['yellow', 'Yardım'],
  faq: ['yellow', 'SSS'],
  warning: ['orange', 'Uyarı'],
  caution: ['orange', 'Dikkat'],
  attention: ['orange', 'Dikkat'],
  failure: ['red', 'Başarısız'],
  fail: ['red', 'Başarısız'],
  missing: ['red', 'Eksik'],
  danger: ['red', 'Tehlike'],
  error: ['red', 'Hata'],
  bug: ['red', 'Hata'],
  example: ['purple', 'Örnek'],
  quote: ['gray', 'Alıntı'],
  cite: ['gray', 'Alıntı'],
  // PDF vurguları (shared/pdfnotes.js)
  'vurgu-sarı': ['yellow', 'Vurgu'],
  'vurgu-yeşil': ['green', 'Vurgu'],
  'vurgu-mavi': ['blue', 'Vurgu'],
  'vurgu-kırmızı': ['red', 'Vurgu'],
};

/** Kutunun ilk satırı: "[!tür]", isteğe bağlı katlama işareti (+/-) ve başlık. */
export const CALLOUT_RE = /^\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*(.*)$/u;

export function calloutKind(type: string): { color: string; title: string } {
  const [color, title] = KINDS[type.toLowerCase()] ?? ['blue', type.charAt(0).toUpperCase() + type.slice(1)];
  return { color, title };
}
