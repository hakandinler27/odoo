import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Vault } from '../electron/vault.js';
import { vaultSuite } from './vault-suite.js';

async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return new Vault(root).open({ watch: false });
}
const read = (v, rel) => fs.readFile(path.join(v.root, rel), 'utf8');

vaultSuite('', makeVault, read);

test('masaüstü: abs kasa dışını ve gizli yolları reddeder, mutlak yol döndürür', async () => {
  const v = await makeVault({ 'a.md': '' });
  assert.throws(() => v.abs('../x.md'), /Geçersiz yol/);
  assert.throws(() => v.abs('.git/config'), /Gizli yol/);
  assert.equal(v.abs('klasör/b.md'), path.join(v.root, 'klasör', 'b.md'));
  assert.equal(v.check('klasör/./b.md'), 'klasör/b.md');
});
