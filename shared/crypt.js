// Parola korumalı notların dosya biçimi ve şifrelemesi (masaüstü ve mobil ortak; WebCrypto).
//
//   ---
//   defter-sifreli: 1
//   ---
//   (insan için kısa açıklama)
//
//   ```
//   defter-enc:v1:pbkdf2-sha256:600000:<tuz>:<nonce>:<şifreli metin + doğrulama etiketi>
//   ```
//
// - Anahtar: PBKDF2-SHA256(parola NFC, 16 baytlık rastgele tuz, tur sayısı) → AES-256-GCM. Tuz ve 12 baytlık
//   nonce HER kayıtta yenilenir; bir anahtar–nonce çifti iki kez kullanılmaz.
// - Son `:` işaretine kadarki başlık (sürüm, yöntem, tur, tuz, nonce) AAD olarak doğrulanır: değiştirilirse not açılmaz.
// - Yük tek satırdır: git iki farklı kaydı satır satır karıştıramaz, her zaman çakışma bildirir.
// - Frontmatter ve açıklama gizli ya da doğrulanmış değildir; yalnız dosyanın ne olduğunu söyler.

import { L } from './i18n.js';

export const ITERATIONS = 600_000;
/** Bozuk ya da kötü niyetli bir dosya uygulamayı dakikalarca kilitlemesin. */
const MAX_ITERATIONS = 10_000_000;
const PREFIX = 'defter-enc:';
const LINE = /^[ \t]*(defter-enc:v\d+:\S+)[ \t]*\r?$/m;
const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?(?:\n|$)/;

const encoder = new TextEncoder();

/** @param {'password' | 'damaged' | 'version'} code */
const cryptError = (code, message) => Object.assign(new Error(message), { code });

/** Dosya içeriği şifreli bir not mu? (Yalnız biçime bakar; açılabileceği anlamına gelmez.) */
export function isEncrypted(content) {
  const text = String(content ?? '');
  const front = FRONT.exec(text.slice(0, 4096));
  return !!front && /^defter-sifreli[ \t]*:/m.test(front[1]) && LINE.test(text);
}

function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
function fromBase64(text) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4) throw damaged();
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

const damaged = () => cryptError('damaged', L('Şifreli dosya bozuk ya da eksik. Dosya değiştirilmedi; eski sürümlerinden birini deneyebilirsin.'));

/** Dosyadan yükü ayırır; biçim bozuksa açıklayıcı hata fırlatır. */
export function parsePayload(content) {
  if (/^(<{7}|={7}|>{7})(?: |\r?$)/m.test(String(content))) throw cryptError('damaged', L('Dosyada çözülmemiş bir eşitleme çakışması var. Önce çakışmada bir tarafı seç.'));
  const lines = [...String(content).matchAll(new RegExp(LINE, 'gm'))].map((m) => m[1]);
  if (lines.length !== 1) throw damaged();
  const parts = lines[0].split(':');
  if (parts[1] !== 'v1' || (parts.length >= 3 && parts[2] !== 'pbkdf2-sha256')) {
    throw cryptError('version', L('Bu not uygulamanın daha yeni bir sürümüyle şifrelenmiş. Onedaisy Note\'u güncelle.'));
  }
  if (parts.length !== 7) throw damaged();
  const iterations = Number(parts[3]);
  // Alt sınır: tur sayısı düşürülmüş bir dosyayla parola tahminini kolaylaştırma denemesi kabul edilmez.
  if (!/^\d+$/.test(parts[3]) || iterations < ITERATIONS || iterations > MAX_ITERATIONS) throw damaged();
  const salt = fromBase64(parts[4]);
  const nonce = fromBase64(parts[5]);
  const data = fromBase64(parts[6]);
  if (salt.length !== 16 || nonce.length !== 12 || data.length < 16) throw damaged();
  return { header: parts.slice(0, 6).join(':'), iterations, salt, nonce, data };
}

/**
 * Parolayı, içeriği geri okunamayan bir anahtar nesnesine çevirir; bellekte yalnız bu tutulur (diske hiç yazılmaz).
 * @param {string} password
 */
export function passwordKey(password) {
  return crypto.subtle.importKey('raw', encoder.encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
}

const derive = (key, salt, iterations) =>
  crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

/** Bir sonraki kayıt için yeni tuz ve ondan türetilen anahtar. Yavaş adım budur; kayıttan önce hazırlanabilir. Tek kullanımlıktır. */
export async function freshKey(key) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt, aes: await derive(key, salt, ITERATIONS) };
}

/**
 * Metni şifreleyip dosya içeriğini döndürür. Sonuç, döndürülmeden önce yeniden çözülerek denetlenir.
 * @param {string} text
 * @param {CryptoKey} key passwordKey sonucu
 * @param {{ salt: Uint8Array, aes: CryptoKey }} [prepared] freshKey sonucu (her biri bir kez kullanılmalı)
 */
export async function encryptNote(text, key, prepared) {
  const { salt, aes } = prepared ?? (await freshKey(key));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const header = `${PREFIX}v1:pbkdf2-sha256:${ITERATIONS}:${toBase64(salt)}:${toBase64(nonce)}`;
  const params = { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(header) };
  const data = new Uint8Array(await crypto.subtle.encrypt(params, aes, encoder.encode(text)));
  const content = [
    '---',
    'defter-sifreli: 1',
    '---',
    // i18n-ignore: dosya biçiminin parçası, her dilde aynıdır.
    'Bu not Onedaisy Note ile parola korumalı olarak şifrelenmiştir. Açmak için Onedaisy Note\'ta aç ve parolasını gir.',
    // i18n-ignore
    'Aşağıdaki satırı değiştirme: değişirse not bir daha açılamaz. Unutulan parola kurtarılamaz.',
    '',
    '```',
    `${header}:${toBase64(data)}`,
    '```',
    '',
  ].join('\n');
  const back = parsePayload(content);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: back.nonce, additionalData: encoder.encode(back.header) }, aes, back.data);
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(plain) !== text) throw new Error(L('Şifreleme doğrulanamadı; dosyaya yazılmadı.'));
  return content;
}

/** Dosya içeriğini çözer. Hata `code`: 'password' (parola yanlış ya da veri değiştirilmiş), 'damaged', 'version'. */
export async function decryptNote(content, key) {
  const { header, iterations, salt, nonce, data } = parsePayload(content);
  const aes = await derive(key, salt, iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(header) }, aes, data);
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(plain);
  } catch {
    throw cryptError('password', L('Parola yanlış (ya da dosya değiştirilmiş). Dosyaya dokunulmadı.'));
  }
}
