// Ek dosya türleri (görsel, ses, video, PDF) ve HTTP Range ayrıştırma.
// Hem ana süreç (protokol, kasa) hem arayüz (gömme, görüntüleyici) kullanır; saf işlevlerdir.

/** uzantı -> [tür, MIME]. `.webm` ses de taşıyabilir; <video> ikisini de oynatır. */
const TYPES = {
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'],
  svg: ['image', 'image/svg+xml'],
  bmp: ['image', 'image/bmp'],
  avif: ['image', 'image/avif'],
  mp3: ['audio', 'audio/mpeg'],
  wav: ['audio', 'audio/wav'],
  m4a: ['audio', 'audio/mp4'],
  ogg: ['audio', 'audio/ogg'],
  flac: ['audio', 'audio/flac'],
  mp4: ['video', 'video/mp4'],
  webm: ['video', 'video/webm'],
  ogv: ['video', 'video/ogg'],
  mov: ['video', 'video/quicktime'],
  mkv: ['video', 'video/x-matroska'],
  pdf: ['pdf', 'application/pdf'],
};

/** Desteklenen ek uzantıları (noktasız, küçük harf). */
export const MEDIA_EXTENSIONS = Object.keys(TYPES);

/** "klasör/Dosya.MP4" -> "mp4"; uzantı yoksa "". */
export function extensionOf(path) {
  const name = String(path ?? '').replace(/[?#].*$/, '');
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Dosyanın türü; desteklenmiyorsa null.
 * @returns {'image' | 'audio' | 'video' | 'pdf' | null}
 */
export function mediaKind(path) {
  const ext = extensionOf(path);
  return Object.hasOwn(TYPES, ext) ? TYPES[ext][0] : null;
}

/** Görsel, ses, video ya da PDF mi? (Kasaya ek olarak kaydedilebilen ve sekmede açılabilen dosyalar.) */
export const isMediaPath = (path) => mediaKind(path) != null;

/** Protokolün kendi akışıyla (Range destekli) sunduğu türler. Görseller eski yoldan sunulur. */
export function isStreamedPath(path) {
  const kind = mediaKind(path);
  return kind === 'audio' || kind === 'video' || kind === 'pdf';
}

export function mimeType(path) {
  const ext = extensionOf(path);
  return Object.hasOwn(TYPES, ext) ? TYPES[ext][1] : 'application/octet-stream';
}

/**
 * HTTP `Range` üstbilgisini çözer (RFC 9110 §14).
 * - null: aralık yok ya da yok sayılmalı (bozuk sözdizimi, bayt dışı birim, çoklu aralık) -> 200, tüm dosya
 * - 'unsatisfiable': aralık dosyanın dışında -> 416
 * - { start, end }: kapsayıcı bayt aralığı -> 206
 * @param {string | null | undefined} header
 * @param {number} size dosya boyutu (bayt)
 * @returns {null | 'unsatisfiable' | { start: number, end: number }}
 */
export function parseRange(header, size) {
  if (!header || !Number.isSafeInteger(size) || size < 0) return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m || (m[1] === '' && m[2] === '')) return null;
  const first = m[1] === '' ? null : Number(m[1]);
  const last = m[2] === '' ? null : Number(m[2]);
  if ((first != null && !Number.isSafeInteger(first)) || (last != null && !Number.isSafeInteger(last))) return null;
  if (first == null) {
    // Sondan N bayt: "bytes=-500"
    if (last === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - last), end: size - 1 };
  }
  if (last != null && last < first) return null; // Geçersiz aralık yok sayılır.
  if (first >= size) return 'unsatisfiable';
  return { start: first, end: last == null ? size - 1 : Math.min(last, size - 1) };
}

/**
 * Gömme boyutu: `![[video.mp4|400]]` -> genişlik, `|400x300` -> genişlik ve yükseklik.
 * Sayı değilse (takma ad) null.
 * @returns {{ width: number, height: number | null } | null}
 */
export function parseEmbedSize(alias) {
  const m = /^\s*(\d{1,5})(?:\s*[x×]\s*(\d{1,5}))?\s*$/i.exec(String(alias ?? ''));
  if (!m) return null;
  const width = Number(m[1]);
  const height = m[2] ? Number(m[2]) : null;
  return width > 0 && (height == null || height > 0) ? { width, height } : null;
}

/** `[[dosya.pdf#page=3]]` bağlantısının `#` sonrası kısmından sayfa numarası; yoksa null. */
export function pdfPage(fragment) {
  const m = /(?:^|&)page=(\d{1,6})(?:&|$)/i.exec(String(fragment ?? '').replace(/^#/, ''));
  const page = m ? Number(m[1]) : 0;
  return page > 0 ? page : null;
}
