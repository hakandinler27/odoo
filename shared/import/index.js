// İçe aktarma: biçim algılama, önizleme (yazmadan sayma), geçici klasöre yazıp tek adımda yerine taşıma ve rapor.
import { L } from '../i18n.js';
import { fold } from '../links.js';
import { importBear } from './bear.js';
import { importEvernote } from './evernote.js';
import { importGeneric, NOTE_RE } from './generic.js';
import { importJoplin, ITEM, parseItem } from './joplin.js';
import { importKeep, isKeepNote } from './keep.js';
import { importLogseq } from './logseq.js';
import { importNotion } from './notion.js';
import { Output, reportName } from './output.js';
import { ImportError, openSources, readText } from './sources.js';
import { cleanName, isoDate } from './util.js';

export { ImportError } from './sources.js';

export const FORMATS = {
  notion: { label: 'Notion', run: importNotion },
  evernote: { label: 'Evernote', run: importEvernote },
  joplin: { label: 'Joplin', run: importJoplin },
  logseq: { label: 'Logseq', run: importLogseq },
  keep: { label: 'Google Keep', run: importKeep },
  bear: { label: 'Bear', run: importBear },
  generic: { label: 'Markdown / HTML', run: importGeneric },
};

/** Sorun türlerinin raporda ve önizlemede görünen adları. */
export const issueLabel = (kind) =>
  ({
    failed: L('Aktarılamadı (hata)'),
    corrupt: L('Bozuk ya da okunamayan'),
    encrypted: L('Şifreli; içeriği aktarılamadı'),
    'too-big': L('Boyut sınırını aştığı için atlandı'),
    unsafe: L('Güvenli olmayan yol; atlandı'),
    nested: L('Çok derin iç içe arşiv; açılmadı'),
    unsupported: L('Desteklenmeyen içerik'),
    blocked: L('Çalıştırılabilir ek; adının sonuna “.engellendi” eklendi'),
    'missing-file': L('Notta geçen ek kaynakta yok'),
    'broken-link': L('Hedefi bulunamayan bağlantı; olduğu gibi bırakıldı'),
    lossy: L('Eksik aktarıldı'),
    trashed: L('Çöp kutusundaki not; atlandı'),
  })[kind] ?? kind;

/** @param {import('./sources.js').Entry[]} entries */
export async function detectFormat(entries) {
  const has = (re) => entries.some((e) => re.test(e.path));
  if (has(/\.enex$/i)) return 'evernote';
  const items = entries.filter((e) => ITEM.test(e.path)).slice(0, 5);
  for (const e of items) if (parseItem((await readText(e).catch(() => null)) ?? '')) return 'joplin';
  if (has(/(?:^|\/)logseq\/config\.edn$/) || (has(/(?:^|\/)journals\/\d{4}[_-]\d\d[_-]\d\d\.(?:md|org)$/) && has(/(?:^|\/)pages\//))) return 'logseq';
  if (has(/\.textbundle\//i)) return 'bear';
  if (has(/[ _-][\da-f]{32}(?:_all)?\.(?:md|csv|html)$/i)) return 'notion';
  for (const e of entries.filter((x) => /\.json$/i.test(x.path)).slice(0, 5)) {
    try {
      if (isKeepNote(JSON.parse((await readText(e, 5e6)) ?? ''))) return 'keep';
    } catch {}
  }
  return 'generic';
}

/** Kasada henüz olmayan bir hedef klasör yolu: "Ad", "Ad 2"… `exists(yol)` söyler. */
export async function freeTarget(wanted, exists) {
  const parts = String(wanted ?? '').split(/[\\/]/).filter((p) => p.trim()).slice(0, 10).map((p) => cleanName(p, L('İçe aktarılanlar')));
  const base = parts.join('/') || L('İçe aktarılanlar');
  for (let i = 1; ; i++) {
    const path = i > 1 ? `${base} ${i}` : base;
    if (!(await exists(path))) return path;
  }
}

/**
 * @param {object} job
 * @param {import('./sources.js').Entry[]} job.inputs seçilen dosyalar (klasörse içindekiler)
 * @param {string} [job.format] 'auto' ya da FORMATS anahtarı
 * @param {{ trashed?: boolean }} [job.options]
 * @param {import('../core/fs.js').VaultFs | null} [job.fs] null: yalnız önizleme
 * @param {string} [job.target] kasadaki hedef klasör (henüz yok)
 * @param {string} [job.stage] fs içindeki geçici klasör
 * @param {string} [job.source] raporda görünen kaynak adı
 * @param {Iterable<string>} [job.existing]
 * @param {Partial<typeof import('./sources.js').LIMITS>} [job.limits]
 * @param {(p: { done: number, total: number, label: string }) => void} [job.progress]
 */
export async function runImport({ inputs, format = 'auto', options = {}, fs = null, target = '', stage = '', source = '', existing = [], limits, progress, now = new Date() }) {
  const out = new Output({ fs, stage, target, existing, progress });
  const entries = await openSources(inputs, { limits, warn: (kind, item) => out.warn(kind, item) });
  const kind = Object.hasOwn(FORMATS, format) ? format : await detectFormat(entries);
  if (!entries.length) throw new ImportError(L('Kaynakta içe aktarılacak dosya bulunamadı.'));
  await FORMATS[kind].run(entries, out, options);
  if (!out.stats.notes && !out.stats.attachments) {
    const { label } = FORMATS[kind];
    throw new ImportError(entries.some((e) => NOTE_RE.test(e.path)) ? L`Kaynakta ${label} biçiminde not bulunamadı. Biçimi “Markdown / HTML” seçerek deneyebilirsin.` : L`Kaynakta ${label} biçiminde not bulunamadı.`);
  }
  const result = {
    format: kind,
    notes: out.stats.notes,
    attachments: out.stats.attachments,
    bytes: out.stats.bytes,
    tags: out.tags.size,
    samples: out.samples,
    issues: [...out.issues].map(([k, v]) => ({ kind: k, label: issueLabel(k), count: v.count, items: v.items.slice(0, 5) })),
    report: null,
  };
  if (fs) {
    await fs.mkdir(stage);
    const name = reportName();
    await fs.writeText(`${stage}/${name}`, report(out, { kind, source, now }), { exclusive: true });
    result.report = name;
  }
  return result;
}

/** Kaynaktan gelen metin raporda kod olarak yazılır: bağlantı, etiket ya da gömme olarak yorumlanmasın. */
const code = (text) => '`' + String(text).replace(/`/g, "'").replace(/\s+/g, ' ') + '`';

function report(out, { kind, source, now }) {
  const lines = [
    `# ${L('İçe aktarma raporu')}`,
    '',
    L`- Kaynak: ${code(source || '?')}`,
    L`- Biçim: ${FORMATS[kind].label}`,
    L`- Tarih: ${isoDate(now)}`,
    L`- Notlar: ${out.stats.notes}`,
    L`- Ek dosyalar: ${out.stats.attachments}`,
    '',
  ];
  if (!out.issues.size) lines.push(L('Her şey aktarıldı; bildirilecek bir sorun yok.'));
  else {
    lines.push(L('## Aktarılamayan ya da değişen içerik'), '');
    for (const [k, issue] of out.issues) {
      lines.push(`### ${issueLabel(k)} (${issue.count})`, '', ...issue.items.map((i) => `- ${code(i)}`));
      if (issue.count > issue.items.length) lines.push(L`- …ve ${issue.count - issue.items.length} tane daha`);
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Geçici klasörü hedefe taşır. Hedef bu arada oluşmuşsa üzerine yazılmaz; bağlantılar hedefin adını
 * taşıyabildiği için başka bir ad da seçilmez, hata verilir.
 */
export async function commitStage(fs, stage, target) {
  if (await fs.exists(target)) throw new ImportError(L`“${target}” klasörü bu arada oluşturulmuş; içe aktarmayı yeniden dene.`);
  const at = target.lastIndexOf('/');
  if (at > 0) await fs.mkdir(target.slice(0, at));
  for (let i = 0; ; i++) {
    try {
      return await fs.rename(stage, target);
    } catch (err) {
      // Windows'ta virüs tarayıcı yeni dosyaları kısa süre açık tutabilir.
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) throw err;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
}

/** Kasadaki dosyaların bağlantı adları (Output.existing için). */
export const existingNames = (paths) => [...new Set([...paths].map((p) => fold(p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, ''))))];
