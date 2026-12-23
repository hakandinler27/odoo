import { isEncrypted } from '../crypt.js';
import { L } from '../i18n.js';
import { isNotePath } from '../links.js';
import { basename } from './path.js';
import { sha1Hex } from './sha1.js';

/*
 * Dosya kurtarma: notların eski sürümleri kasada `.defter/history/` altında düz dosya olarak durur.
 *
 *   .defter/history/<ad>-<yolun sha1 özeti>/meta.json                  → { "path": "klasör/Not.md" }
 *   .defter/history/<ad>-<yolun sha1 özeti>/2026-12-21T10-15-30-123Z.md → o andaki metnin tam kopyası
 *
 * SÜRÜM ALMA KURALI (Vault.write her kayıtta `beforeWrite` çağırır; otomatik kayıt yazma durduktan
 * ~400 ms sonra çalıştığı için her kayıtta kopya almak istemiyoruz):
 *
 *   Yeni metin diskteki metinden farklıysa, ÜZERİNE YAZILMAK ÜZERE OLAN (diskteki) metin şu üç
 *   durumdan birinde sürüm olarak saklanır:
 *     1. Bu not, kasa açıldığından beri ilk kez yazılıyor       → önceki oturumların son hâli korunur.
 *     2. Notun son yazılışının üzerinden en az 2 dakika geçmiş  → yeni bir yazma dalgası başlıyor;
 *                                                                  dalgadan önceki hâl korunur.
 *     3. Son sürümün (ya da son denetimin) üzerinden en az 5 dakika geçmiş → kesintisiz uzun yazmada
 *                                                                  5 dakikada bir ara sürüm.
 *   Aradaki kayıtlarda diske hiç dokunulmaz. Boş metin ve en yeni sürümle aynı olan metin saklanmaz.
 *   Sonuç: kaybedilebilecek en fazla şey, tek bir yazma dalgasının son 5 dakikasında yazılıp aynı
 *   dalgada silinen metindir.
 *
 *   Ayrıca not uygulamadan silinmeden hemen önce (`snapshotTree`) ve bir sürüm geri yüklenmeden
 *   hemen önce (`snapshot`) o anki metin koşulsuz saklanır.
 *
 * SAKLAMA: not başına en çok 50 sürüm, en çok 30 gün. Sayı aşılınca en eskiler körlemesine atılmaz;
 * yaşına göre komşularına en yakın duran sürüm seyreltilir (yakın geçmiş sık, eski geçmiş seyrek kalır),
 * böylece yoğun bir gün önceki oturumları silip süpürmez.
 *
 * Buradaki hiçbir hata not kaydetmeyi bozmamalı: dışarıya açık değiştirici işlevler hatayı yutar.
 *
 * Diske yalnız kasa dosya sistemi arayüzüyle (shared/core/fs.js) dokunur; yollar kasa köküne göredir.
 */

export const SNAPSHOT_INTERVAL = 5 * 60 * 1000;
export const BURST_GAP = 2 * 60 * 1000;
export const MAX_SNAPSHOTS = 50;
export const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

const ID_RE = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/;
const idOf = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');
const timeOf = (id) => {
  const m = ID_RE.exec(id);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]) : NaN;
};

/** Notun geçmiş klasörünün adı: okunabilir kısa ad + yolun özeti (Windows'ta da geçerli bir ad). */
export function historyKey(rel) {
  const hash = sha1Hex(rel).slice(0, 16);
  const stem = basename(rel)
    .replace(/\.md$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+/, '')
    .slice(0, 40)
    .trim();
  return `${stem || 'not'}-${hash}`;
}

export class History {
  /** Sınamalarda saat buradan değiştirilir. */
  now = Date.now;
  /** rel → { lastWrite, lastSnap }: bu oturumda notun son yazılışı ve son sürüm denetimi. */
  #state = new Map();

  /** @param {import('./fs.js').VaultFs} fs */
  constructor(fs, { log = (err) => console.warn('[geçmiş]', err?.message ?? err) /* i18n-ignore */ } = {}) {
    this.fs = fs;
    /** Kasa köküne göre geçmiş klasörü. */
    this.dir = '.defter/history';
    this.log = log;
  }

  #noteDir(rel) {
    return `${this.dir}/${historyKey(rel)}`;
  }

  /** Notun sürüm kimlikleri, eskiden yeniye. */
  async #ids(dir) {
    const names = (await this.fs.readdir(dir).catch(() => [])).map((e) => e.name);
    return names
      .filter((n) => n.endsWith('.md') && ID_RE.test(n.slice(0, -3)))
      .map((n) => n.slice(0, -3))
      .sort();
  }

  async #metaPath(dir) {
    try {
      const meta = JSON.parse(await this.fs.readText(`${dir}/meta.json`));
      return typeof meta.path === 'string' && meta.path ? meta.path : null;
    } catch {
      return null;
    }
  }

  /** Metni yeni bir sürüm olarak yazar (en yeni sürümle aynıysa yazmaz), ardından eskileri ayıklar. */
  async #store(rel, content) {
    if (!content) return;
    const dir = this.#noteDir(rel);
    const ids = await this.#ids(dir);
    const newest = ids.at(-1);
    if (newest && (await this.fs.readText(`${dir}/${newest}.md`).catch(() => null)) === content) return;
    await this.fs.mkdir(dir);
    await this.fs.writeText(`${dir}/meta.json`, JSON.stringify({ path: rel }, null, 2));
    // Kimlikler sıralı ve benzersiz kalsın: aynı milisaniyeye (ya da geri alınmış saate) denk gelirse ileri kaydır.
    let ms = Math.max(this.now(), newest ? timeOf(newest) + 1 : 0);
    for (;;) {
      try {
        await this.fs.writeText(`${dir}/${idOf(ms)}.md`, content, { exclusive: true });
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        ms++;
      }
    }
    await this.#prune(dir).catch(this.log);
  }

  async #prune(dir) {
    const now = this.now();
    let snaps = (await this.#ids(dir)).map((id) => ({ id, time: timeOf(id) }));
    const drop = snaps.filter((s) => now - s.time > MAX_AGE);
    snaps = snaps.filter((s) => now - s.time <= MAX_AGE);
    while (snaps.length > MAX_SNAPSHOTS) {
      // İlk ve son sürüm kalır; komşularının arası yaşına oranla en dar olan sürüm atılır.
      let at = 1;
      let best = Infinity;
      for (let i = 1; i < snaps.length - 1; i++) {
        const score = (snaps[i + 1].time - snaps[i - 1].time) / Math.max(now - snaps[i].time, 1);
        if (score < best) [best, at] = [score, i];
      }
      drop.push(...snaps.splice(at, 1));
    }
    await Promise.all(drop.map((s) => this.fs.remove(`${dir}/${s.id}.md`)));
  }

  /**
   * Vault.write diske yazmadan hemen önce çağırır; kural dosyanın başında anlatılıyor.
   * Asla hata fırlatmaz.
   */
  async beforeWrite(rel, next) {
    try {
      const now = this.now();
      const st = this.#state.get(rel);
      if (st && now - st.lastWrite < BURST_GAP && now - st.lastSnap < SNAPSHOT_INTERVAL) {
        st.lastWrite = now;
        return;
      }
      const old = await this.fs.readText(rel).catch((err) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (old === next) return; // Değişiklik yok: yazma dalgası başlamış sayılmaz.
      this.#state.set(rel, { lastWrite: now, lastSnap: now });
      // Not şu an şifreleniyorsa düz metni geçmişe girmez (metin zaten şifreli olarak yazılacak);
      // ilk şifreli hâli bir sonraki kayıtta saklansın diye dalga baştan başlar.
      if (old && isEncrypted(next) && !isEncrypted(old)) this.#state.delete(rel);
      else if (old) await this.#store(rel, old);
    } catch (err) {
      this.log(err);
    }
  }

  /** Verilen metni koşulsuz saklar (geri yüklemeden önce editördeki metin). Asla hata fırlatmaz. */
  async snapshot(rel, content) {
    try {
      if (!isNotePath(rel)) return;
      await this.#store(rel, String(content ?? ''));
      const st = this.#state.get(rel);
      if (st) st.lastSnap = this.now();
    } catch (err) {
      this.log(err);
    }
  }

  /** Silinmek üzere olan notun (ya da klasördeki bütün notların) diskteki metnini saklar. Asla hata fırlatmaz. */
  async snapshotTree(rel) {
    try {
      const stat = await this.fs.stat(rel);
      if (stat.isDir) {
        for (const e of await this.fs.readdir(rel)) {
          if (e.name.startsWith('.') || e.name === 'node_modules') continue;
          if (e.isDir || (e.isFile && isNotePath(e.name))) await this.snapshotTree(`${rel}/${e.name}`);
        }
      } else if (stat.isFile && isNotePath(rel)) {
        await this.#store(rel, await this.fs.readText(rel));
        this.#state.delete(rel);
      }
    } catch (err) {
      this.log(err);
    }
  }

  /** Not ya da klasör taşınınca geçmişi yeni yola bağlar. Asla hata fırlatmaz. */
  async rename(from, to) {
    try {
      const remap = (p) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : null);
      for (const [rel, st] of [...this.#state]) {
        const next = remap(rel);
        if (!next) continue;
        this.#state.delete(rel);
        this.#state.set(next, st);
      }
      for (const { name } of await this.fs.readdir(this.dir).catch(() => [])) {
        try {
          const dir = `${this.dir}/${name}`;
          const old = await this.#metaPath(dir);
          const next = old && remap(old);
          if (!next) continue;
          const target = this.#noteDir(next);
          if (target !== dir) {
            // Hedef yolun (daha önce silinmiş bir nottan kalma) geçmişi varsa ikisi birleştirilir.
            await this.fs.mkdir(target);
            for (const id of await this.#ids(dir)) {
              await this.fs.rename(`${dir}/${id}.md`, `${target}/${id}.md`);
            }
            await this.fs.remove(dir);
          }
          await this.fs.writeText(`${target}/meta.json`, JSON.stringify({ path: next }, null, 2));
          await this.#prune(target);
        } catch (err) {
          this.log(err);
        }
      }
    } catch (err) {
      this.log(err);
    }
  }

  /** Notun sürümleri, yeniden eskiye: [{ id, time, size }]. */
  async list(rel) {
    const dir = this.#noteDir(rel);
    const out = [];
    for (const id of (await this.#ids(dir)).reverse()) {
      const stat = await this.fs.stat(`${dir}/${id}.md`).catch(() => null);
      if (stat) out.push({ id, time: timeOf(id), size: stat.size });
    }
    return out;
  }

  async read(rel, id) {
    if (!ID_RE.test(String(id))) throw new Error(L`Geçersiz sürüm: ${id}`);
    return this.fs.readText(`${this.#noteDir(rel)}/${id}.md`);
  }

  /** Geçmişi olup kasada artık bulunmayan notlar, son sürümü en yeni olan başta: [{ path, time, count }]. */
  async deleted() {
    const out = [];
    for (const { name } of await this.fs.readdir(this.dir).catch(() => [])) {
      const dir = `${this.dir}/${name}`;
      const rel = await this.#metaPath(dir);
      if (!rel || historyKey(rel) !== name) continue;
      const ids = await this.#ids(dir);
      if (!ids.length) continue;
      const there = await this.fs.exists(rel);
      if (!there) out.push({ path: rel, time: timeOf(ids.at(-1)), count: ids.length });
    }
    return out.sort((a, b) => b.time - a.time);
  }

  /** Notun bütün geçmişini kalıcı olarak siler. */
  async remove(rel) {
    this.#state.delete(rel);
    await this.fs.remove(this.#noteDir(rel));
  }
}
