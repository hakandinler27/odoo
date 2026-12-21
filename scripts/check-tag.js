// Yayın öncesi denetim: git etiketi package.json sürümüyle aynı olmalı, kurulum dosyasının adı
// GitHub'ın yeniden adlandırmayacağı türden olmalı (yoksa latest.yml yanlış dosyayı gösterir).
// Kullanım: node scripts/check-tag.js v1.2.3   (etiket verilmezse GITHUB_REF_NAME okunur)
import fs from 'node:fs';
import path from 'node:path';
import { checkTag, isSafeAssetName } from '../shared/update.js';

const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
const tag = process.argv[2] || process.env.GITHUB_REF_NAME || '';
const fail = (text) => {
  // "::error::" GitHub Actions özetinde hata olarak görünür.
  console.error(`::error::${text}`);
  process.exit(1);
};

const res = checkTag(tag, pkg.version);
if (!res.ok) fail(res.error);

const pattern = pkg.build?.nsis?.artifactName ?? '';
const asset = pattern.replace(/\$\{version\}/g, pkg.version).replace(/\$\{ext\}/g, 'exe');
if (!asset || /\$\{/.test(asset) || !isSafeAssetName(asset)) {
  fail(`Kurulum dosyası adı "${asset || pattern}" GitHub'da değişir (boşluk ya da özel karakter); build.nsis.artifactName düzeltilmeli.`);
}
console.log(`Etiket ${tag} = sürüm ${res.version}; kurulum dosyası ${asset}`);
