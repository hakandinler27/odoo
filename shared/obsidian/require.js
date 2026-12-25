// Obsidian eklentilerinin `require(...)` çağrıları için modül çözümleme (yan etkisiz; arayüz gerçek modülleri verir).
import { L } from '../i18n.js';

/** Arayüz sürecinde bulunmayan Node/Electron modülleri. */
export const NODE_MODULES = new Set([
  'electron', '@electron/remote', 'fs', 'fs/promises', 'path', 'os', 'child_process', 'crypto', 'http', 'https', 'http2',
  'net', 'tls', 'dns', 'dgram', 'url', 'util', 'stream', 'events', 'zlib', 'buffer', 'process', 'worker_threads',
  'cluster', 'readline', 'vm', 'module', 'assert', 'querystring', 'string_decoder', 'timers', 'tty', 'v8', 'perf_hooks',
  'original-fs', 'constants',
]);

export class RequireError extends Error {
  /** @param {string} message @param {'node' | 'missing'} kind @param {string} module */
  constructor(message, kind, module) {
    super(message);
    this.name = 'RequireError';
    this.kind = kind;
    this.module = module;
  }
}

/**
 * @param {string} name istenen modül
 * @param {Record<string, unknown>} registry Onedaisy Note'un sağladığı modüller (obsidian, @codemirror/*, @lezer/*)
 * @returns {unknown}
 */
export function resolveModule(name, registry) {
  const key = String(name);
  if (Object.hasOwn(registry, key)) return registry[key];
  const bare = key.replace(/^node:/, '');
  if (key.startsWith('node:') || NODE_MODULES.has(bare) || NODE_MODULES.has(bare.split('/')[0])) {
    throw new RequireError(
      L`require('${key}'): Node.js/Electron modülleri Onedaisy Note'ta desteklenmiyor (eklentiler arayüz sürecinde, Node erişimi olmadan çalışır)`,
      'node',
      key,
    );
  }
  if (/^@(codemirror|lezer)\//.test(key)) {
    throw new RequireError(L`require('${key}'): Onedaisy Note bu CodeMirror/Lezer paketini içermiyor`, 'missing', key);
  }
  throw new RequireError(L`require('${key}'): modül bulunamadı (Onedaisy Note'ta desteklenmiyor; eklenti paketine gömülmüş olmalıydı)`, 'missing', key);
}
