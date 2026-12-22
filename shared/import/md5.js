// MD5: yalnız Evernote'un <en-media hash="…"> ile <resource> eşlemesi için (güvenlik amacıyla kullanılmaz).
const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const K = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);

/** @param {Uint8Array} bytes @returns {string} küçük harf onaltılık */
export function md5(bytes) {
  const len = bytes.length;
  const tail = new Uint8Array(((len % 64) + 9 > 64 ? 128 : 64));
  const whole = len - (len % 64);
  tail.set(bytes.subarray(whole));
  tail[len % 64] = 0x80;
  const tv = new DataView(tail.buffer);
  tv.setUint32(tail.length - 8, (len * 8) >>> 0, true);
  tv.setUint32(tail.length - 4, Math.floor(len / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  const m = new Int32Array(16);
  const chunk = (src, at) => {
    for (let i = 0, p = at; i < 16; i++, p += 4) m[i] = src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) (f = (b & c) | (~b & d)), (g = i);
      else if (i < 32) (f = (d & b) | (~d & c)), (g = (5 * i + 1) & 15);
      else if (i < 48) (f = b ^ c ^ d), (g = (3 * i + 5) & 15);
      else (f = c ^ (b | ~d)), (g = (7 * i) & 15);
      f = (f + a + K[i] + m[g]) | 0;
      a = d;
      d = c;
      c = b;
      const s = S[(i >> 4) * 4 + (i & 3)];
      b = (b + ((f << s) | (f >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  };
  for (let i = 0; i < whole; i += 64) chunk(bytes, i);
  for (let i = 0; i < tail.length; i += 64) chunk(tail, i);
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((v, i) => out.setInt32(i * 4, v, true));
  return [...new Uint8Array(out.buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
