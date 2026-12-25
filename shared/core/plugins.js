// Eklentiler kasanın içinde, `.defter/plugins/` altında durur:
//   .defter/plugins/<kimlik>/main.js   (+ isteğe bağlı manifest.json ve styles.css)
//   .defter/plugins/<kimlik>.js        (tek dosyalık eklenti)
// Bu dosya Node'a bağımlı değildir: diske kasa dosya sistemi arayüzüyle (shared/core/fs.js) dokunur.
import { L, locale } from '../i18n.js';
import { extname, normalize } from './path.js';

/** Kasa köküne göre eklenti klasörü. */
export const PLUGIN_DIR = '.defter/plugins';

export const PLUGIN_MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const text = (value, fallback = '') => (typeof value === 'string' ? value.slice(0, 300) : fallback);

/** Kasadaki eklentileri listeler (etkin olup olmadıklarına arayüz karar verir). */
export async function listPlugins(fs) {
  const readText = (file) => fs.readText(file).catch(() => null);
  const entries = await fs.readdir(PLUGIN_DIR).catch(() => []);
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    if (e.isFile && /\.m?js$/.test(e.name)) {
      const id = e.name.replace(/\.m?js$/, '');
      out.push({ id, entry: e.name, name: id, description: '', version: '', css: '' });
    } else if (e.isDir && (await readText(`${PLUGIN_DIR}/${e.name}/main.js`)) != null) {
      let manifest = {};
      try {
        manifest = JSON.parse((await readText(`${PLUGIN_DIR}/${e.name}/manifest.json`)) ?? '{}') ?? {};
      } catch {}
      out.push({
        id: e.name,
        entry: e.name + '/main.js',
        name: text(manifest.name, e.name),
        description: text(manifest.description),
        version: text(manifest.version),
        css: (await readText(`${PLUGIN_DIR}/${e.name}/styles.css`)) ?? '',
      });
    }
  }
  return out;
}

/**
 * Eklenti klasöründeki bir dosyayı (klasöre göre yol) okur: { mime, bytes }.
 * Klasörün dışına çıkan ya da izin verilmeyen türde bir yol için null döner.
 */
export async function readPluginFile(fs, rel) {
  const file = normalize(String(rel));
  const mime = PLUGIN_MIME[extname(file).toLowerCase()];
  if (!mime || !file || String(rel).startsWith('/') || file === '..' || file.startsWith('../')) return null;
  try {
    return { mime, bytes: await fs.readBytes(`${PLUGIN_DIR}/${file}`) };
  } catch {
    return null;
  }
}

/** Örnek eklentinin açıklamaları oluşturulduğu andaki dildedir; klasör adı, komut kimliği ve blok adı hep aynıdır. */
const sampleManifest = () => ({
  name: L('Örnek eklenti'),
  version: '1.0.0',
  description: L('Okuma süresi göstergesi, tarih damgası komutu ve ```ilerleme kod bloğu.'),
});

const sampleMain = () => `// ${L('Onedaisy Note örnek eklentisi. Bu dosyayı değiştirip Eklentiler penceresinden "Yeniden yükle" de.')}
// ${L('API\'nin tamamı README\'nin "Eklentiler" bölümünde.')}

export function activate(defter) {
  // 1) ${L('Durum çubuğunda okuma süresi')}
  const item = defter.addStatusItem('');
  const update = () => {
    const words = defter.editor.getText().trim().split(/\\s+/).filter(Boolean).length;
    item.textContent = words ? Math.max(1, Math.round(words / 200)) + ' ${L('dk okuma')}' : '';
  };
  defter.on('note-open', update);
  defter.on('note-change', update);
  update();

  // 2) ${L('Komut paletinde bir komut (kısayolu da var)')}
  defter.addCommand({
    id: 'tarih-damgasi',
    name: '${L('Tarih damgası ekle')}',
    keys: 'Ctrl+Alt+T',
    run: () => defter.editor.insert(new Date().toLocaleString('${locale()}')),
  });

  // 3) ${L('Özel kod bloğu:')}
  //    \`\`\`ilerleme
  //    ${L('Kitap')}: 40
  //    \`\`\`
  defter.registerCodeBlock('ilerleme', (source, el) => {
    for (const line of source.split('\\n')) {
      const m = /^(.*?):\\s*(\\d+)/.exec(line);
      if (!m) continue;
      const row = el.appendChild(document.createElement('div'));
      row.className = 'ornek-ilerleme';
      row.appendChild(document.createElement('span')).textContent = m[1];
      const bar = row.appendChild(document.createElement('progress'));
      bar.max = 100;
      bar.value = Number(m[2]);
      row.appendChild(document.createElement('span')).textContent = m[2] + '%';
    }
  });

  defter.addStyle('.ornek-ilerleme { display: flex; align-items: center; gap: 10px; margin: 4px 0; } .ornek-ilerleme progress { flex: 1; accent-color: var(--accent); }');
}
`;

/** Örnek eklentiyi (yoksa) oluşturur; kimliğini döndürür. */
export async function createSamplePlugin(fs) {
  const dir = `${PLUGIN_DIR}/ornek`;
  await fs.mkdir(dir);
  const write = (name, content) => fs.writeText(`${dir}/${name}`, content, { exclusive: true }).catch(() => {});
  await write('manifest.json', JSON.stringify(sampleManifest(), null, 2) + '\n');
  await write('main.js', sampleMain());
  return 'ornek';
}
