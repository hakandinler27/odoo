// Kasayla birlikte taşınan küçük arayüz verileri: `.defter/` altında, adı sabit listede olan JSON dosyaları
// (mantık: shared/core/data.js; burada kasa köküyle çağrılan masaüstü biçimi).
import * as core from '../shared/core/data.js';
import { nodeFs } from './node-fs.js';

export { DATA_FILES } from '../shared/core/data.js';

/** Dosyanın içeriğini döndürür; dosya yoksa null. Bozuk dosya `.bak` olarak kenara alınır ve null döner. */
export const readData = (root, name) => core.readData(nodeFs(root), name);

/** Değeri JSON olarak yazar (önce geçici dosyaya, sonra yerine taşıyarak). */
export const writeData = (root, name, value) => core.writeData(nodeFs(root), name, value, process.pid);
