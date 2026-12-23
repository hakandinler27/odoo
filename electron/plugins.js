// Eklentiler kasanın içinde, `.defter/plugins/` altında durur (ayrıntı ve mantık: shared/core/plugins.js).
// Kod arayüz sürecinde, `defter-plugin://` şemasından ES modülü olarak yüklenir.
import path from 'node:path';
import * as core from '../shared/core/plugins.js';
import { L } from '../shared/i18n.js';
import { nodeFs } from './node-fs.js';

export const pluginDir = (root) => path.join(root, '.defter', 'plugins');

/** Kasadaki eklentileri listeler (etkin olup olmadıklarına arayüz karar verir). */
export const listPlugins = (root) => core.listPlugins(nodeFs(root));

/** `defter-plugin://p/<yol>` isteğini eklenti klasöründeki dosyayla yanıtlar. */
export async function servePlugin(root, url) {
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  const file = await core.readPluginFile(nodeFs(root), rel);
  if (!file) return new Response(L('Bulunamadı'), { status: 404 });
  return new Response(file.bytes, {
    headers: { 'content-type': file.mime, 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
  });
}

/** Örnek eklentiyi (yoksa) oluşturur; kimliğini döndürür. */
export const createSamplePlugin = (root) => core.createSamplePlugin(nodeFs(root));
