import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import { L } from '../shared/i18n.js';
import { mimeType, parseRange } from '../shared/media.js';

/**
 * Bir dosyayı HTTP Range destekli olarak sunar (video/ses sarma ve PDF görüntüleyici için).
 * Aralık yoksa 200, geçerli aralıkta 206 + Content-Range, dosya dışı aralıkta 416 döner.
 * @param {string} abs mutlak dosya yolu (çağıran taraf kasa içinde olduğunu doğrulamış olmalı)
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function serveFile(abs, request) {
  let stat;
  try {
    stat = await fs.stat(abs);
  } catch {
    return new Response(L('Bulunamadı'), { status: 404 });
  }
  if (!stat.isFile()) return new Response(L('Bulunamadı'), { status: 404 });
  const size = stat.size;
  const headers = {
    'Content-Type': mimeType(abs),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'Last-Modified': stat.mtime.toUTCString(),
  };
  const range = parseRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const length = end - start + 1;
  headers['Content-Length'] = String(length);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = request.method === 'HEAD' || length <= 0 ? null : Readable.toWeb(createReadStream(abs, { start, end }));
  return new Response(body, { status: range ? 206 : 200, headers });
}
