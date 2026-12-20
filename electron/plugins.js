// Eklentiler kasanın içinde, `.defter/plugins/` altında durur:
//   .defter/plugins/<kimlik>/main.js   (+ isteğe bağlı manifest.json ve styles.css)
//   .defter/plugins/<kimlik>.js        (tek dosyalık eklenti)
// Kod arayüz sürecinde, `defter-plugin://` şemasından ES modülü olarak yüklenir.
import fs from 'node:fs/promises';
import path from 'node:path';

export const pluginDir = (root) => path.join(root, '.defter', 'plugins');

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const readText = (file) => fs.readFile(file, 'utf8').catch(() => null);
const text = (value, fallback = '') => (typeof value === 'string' ? value.slice(0, 300) : fallback);

/** Kasadaki eklentileri listeler (etkin olup olmadıklarına arayüz karar verir). */
export async function listPlugins(root) {
  const dir = pluginDir(root);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    if (e.isFile() && /\.m?js$/.test(e.name)) {
      const id = e.name.replace(/\.m?js$/, '');
      out.push({ id, entry: e.name, name: id, description: '', version: '', css: '' });
    } else if (e.isDirectory() && (await readText(path.join(dir, e.name, 'main.js'))) != null) {
      let manifest = {};
      try {
        manifest = JSON.parse((await readText(path.join(dir, e.name, 'manifest.json'))) ?? '{}') ?? {};
      } catch {}
      out.push({
        id: e.name,
        entry: e.name + '/main.js',
        name: text(manifest.name, e.name),
        description: text(manifest.description),
        version: text(manifest.version),
        css: (await readText(path.join(dir, e.name, 'styles.css'))) ?? '',
      });
    }
  }
  return out;
}

/** `defter-plugin://p/<yol>` isteğini eklenti klasöründeki dosyayla yanıtlar. */
export async function servePlugin(root, url) {
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  const dir = pluginDir(root);
  const file = path.resolve(dir, rel);
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime || !file.startsWith(dir + path.sep)) return new Response('Bulunamadı', { status: 404 });
  try {
    return new Response(await fs.readFile(file), {
      headers: { 'content-type': mime, 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    });
  } catch {
    return new Response('Bulunamadı', { status: 404 });
  }
}

const SAMPLE_MANIFEST = {
  name: 'Örnek eklenti',
  version: '1.0.0',
  description: 'Okuma süresi göstergesi, tarih damgası komutu ve ```ilerleme kod bloğu.',
};

const SAMPLE_MAIN = `// Defter örnek eklentisi. Bu dosyayı değiştirip Eklentiler penceresinden "Yeniden yükle" de.
// API'nin tamamı README'nin "Eklentiler" bölümünde.

export function activate(defter) {
  // 1) Durum çubuğunda okuma süresi
  const item = defter.addStatusItem('');
  const update = () => {
    const words = defter.editor.getText().trim().split(/\\s+/).filter(Boolean).length;
    item.textContent = words ? Math.max(1, Math.round(words / 200)) + ' dk okuma' : '';
  };
  defter.on('note-open', update);
  defter.on('note-change', update);
  update();

  // 2) Komut paletinde bir komut (kısayolu da var)
  defter.addCommand({
    id: 'tarih-damgasi',
    name: 'Tarih damgası ekle',
    keys: 'Ctrl+Alt+T',
    run: () => defter.editor.insert(new Date().toLocaleString('tr-TR')),
  });

  // 3) Özel kod bloğu:
  //    \`\`\`ilerleme
  //    Kitap: 40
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
export async function createSamplePlugin(root) {
  const dir = path.join(pluginDir(root), 'ornek');
  await fs.mkdir(dir, { recursive: true });
  const write = (name, content) => fs.writeFile(path.join(dir, name), content, { flag: 'wx' }).catch(() => {});
  await write('manifest.json', JSON.stringify(SAMPLE_MANIFEST, null, 2) + '\n');
  await write('main.js', SAMPLE_MAIN);
  return 'ornek';
}
