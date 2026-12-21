// Dosya kurtarma. Mantığın tamamı shared/core/history.js içindedir (mobil sürümle ortak);
// burada yalnız masaüstündeki kullanım biçimi korunur: `new History(kasaKökü)`.
import { History as CoreHistory } from '../shared/core/history.js';
import { nodeFs } from './node-fs.js';

export { BURST_GAP, historyKey, MAX_AGE, MAX_SNAPSHOTS, SNAPSHOT_INTERVAL } from '../shared/core/history.js';

export class History extends CoreHistory {
  /** @param {string | import('../shared/core/fs.js').VaultFs} root kasa kökü ya da hazır bir dosya sistemi */
  constructor(root, opts) {
    super(typeof root === 'string' ? nodeFs(root) : root, opts);
  }
}
