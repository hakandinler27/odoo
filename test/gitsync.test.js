import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyGitError,
  commitMessage,
  conflictCopyName,
  DEFAULT_GITIGNORE,
  describeResult,
  maskRemoteUrl,
  parseStatus,
  shortenStderr,
  validateRemoteUrl,
} from '../shared/gitsync.js';

test('uzak adres doğrulama: izin verilen biçimler', () => {
  for (const url of [
    'https://github.com/ali/notlar.git',
    'https://ali@example.com/notlar',
    'ssh://git@example.com:2222/ali/notlar.git',
    'ssh://example.com/~/notlar.git',
    'git@github.com:ali/notlar.git',
    'ali_veli@sunucu.ev:depolar/notlar',
  ]) {
    assert.deepEqual(validateRemoteUrl(`  ${url} `), { ok: true, url }, url);
  }
});

test('uzak adres doğrulama: reddedilenler', () => {
  for (const url of [
    '',
    '   ',
    null,
    42,
    '-oProxyCommand=calc',
    '--upload-pack=touch x',
    'ext::sh -c "touch x"',
    'ext::ssh%20host',
    'https://example.com/a.git --upload-pack=x',
    'https://example.com/a--upload-pack=x',
    'http://example.com/a.git',
    'git://example.com/a.git',
    'ftp://example.com/a.git',
    'file:///tmp/depo.git',
    '/tmp/depo.git',
    'C:\\depolar\\notlar.git',
    '../depo',
    'ssh://-oProxyCommand=x/yol',
    'ssh://-kotu@example.com/yol',
    'git@-oProxyCommand=x:yol',
    '-kotu@example.com:yol',
    'git@example.com:-yol',
    'https://ali:gizli@example.com/a.git',
    'https://example.com',
    'https://example.com/a\nb',
    'transport::adres',
  ]) {
    assert.equal(validateRemoteUrl(url).ok, false, String(url));
  }
  assert.match(validateRemoteUrl('https://ali:gizli@example.com/a.git').error, /Parola/);
});

test('uzak adres doğrulama: yerel yollar yalnız allowLocal ile', () => {
  assert.equal(validateRemoteUrl('/tmp/depo.git', { allowLocal: true }).ok, true);
  assert.equal(validateRemoteUrl('file:///tmp/depo.git', { allowLocal: true }).ok, true);
  assert.equal(validateRemoteUrl('C:\\depo.git', { allowLocal: true }).ok, true);
  assert.equal(validateRemoteUrl('-x', { allowLocal: true }).ok, false);
  assert.equal(validateRemoteUrl('ext::sh', { allowLocal: true }).ok, false);
});

test('adres gösterimi parolayı gizler', () => {
  assert.equal(maskRemoteUrl('https://ali:ghp_abc@github.com/a/b.git'), 'https://ali:***@github.com/a/b.git');
  assert.equal(maskRemoteUrl('https://github.com/a/b.git'), 'https://github.com/a/b.git');
  assert.equal(maskRemoteUrl('git@github.com:a/b.git'), 'git@github.com:a/b.git');
});

test('porcelain v2 durum çıktısı', () => {
  const out = [
    '# branch.oid 1234567890abcdef',
    '# branch.head main',
    '# branch.upstream origin/main',
    '# branch.ab +2 -3',
    '1 .M N... 100644 100644 100644 aaa bbb Ana sayfa.md',
    '1 A. N... 000000 100644 100644 000 ccc işler/Yeni not.md',
    '2 R. N... 100644 100644 100644 ddd ddd R100 Yeni ad.md',
    'Eski ad.md',
    'u UU N... 100644 100644 100644 100644 a b c Çakışan not.md',
    'u DU N... 100644 000000 100644 100644 a b c silinen.md',
    '? izlenmeyen dosya.md',
    '',
  ].join('\0');
  const st = parseStatus(out);
  assert.equal(st.branch, 'main');
  assert.equal(st.upstream, 'origin/main');
  assert.deepEqual([st.ahead, st.behind, st.detached, st.unborn], [2, 3, false, false]);
  assert.deepEqual(st.files, [
    { path: 'Ana sayfa.md', code: '.M' },
    { path: 'işler/Yeni not.md', code: 'A.' },
    { path: 'Yeni ad.md', code: 'R.', from: 'Eski ad.md' },
    { path: 'Çakışan not.md', code: 'UU' },
    { path: 'silinen.md', code: 'DU' },
    { path: 'izlenmeyen dosya.md', code: '??' },
  ]);
  assert.deepEqual(st.conflicts, [
    { path: 'Çakışan not.md', kind: 'both-modified' },
    { path: 'silinen.md', kind: 'deleted-by-us' },
  ]);
});

test('durum: ilk kayıttan önce, ayrık HEAD, boş çıktı', () => {
  const unborn = parseStatus('# branch.oid (initial)\0# branch.head main\0');
  assert.deepEqual([unborn.unborn, unborn.branch, unborn.upstream, unborn.ahead], [true, 'main', null, null]);
  const detached = parseStatus('# branch.oid abc\0# branch.head (detached)\0');
  assert.deepEqual([detached.detached, detached.branch], [true, null]);
  assert.deepEqual(parseStatus('').files, []);
});

test('kayıt iletisi', () => {
  assert.equal(commitMessage(3, new Date(2026, 11, 21, 14, 32)), 'Onedaisy Note: 2026-12-21 14:32 (3 dosya)');
  assert.equal(commitMessage(1, new Date(2027, 0, 5, 9, 4)), 'Onedaisy Note: 2027-01-05 09:04 (1 dosya)');
});

test('çakışma kopyasının adı', () => {
  const d = new Date(2026, 11, 21);
  assert.equal(conflictCopyName('Ad.md', d), 'Ad (çakışma 2026-12-21).md');
  assert.equal(conflictCopyName('işler/alt/Proje planı.md', d), 'işler/alt/Proje planı (çakışma 2026-12-21).md');
  assert.equal(conflictCopyName('Pano.v2.canvas', d), 'Pano.v2 (çakışma 2026-12-21).canvas');
  assert.equal(conflictCopyName('uzantısız', d), 'uzantısız (çakışma 2026-12-21)');
  assert.equal(conflictCopyName('.defter/bookmarks.json', d), '.defter/bookmarks (çakışma 2026-12-21).json');
  const taken = new Set(['Ad (çakışma 2026-12-21).md', 'Ad (çakışma 2026-12-21 2).md']);
  assert.equal(conflictCopyName('Ad.md', d, (c) => taken.has(c)), 'Ad (çakışma 2026-12-21 3).md');
});

test('git hatalarının sınıflandırılması', () => {
  const cases = {
    "fatal: Authentication failed for 'https://github.com/a/b.git/'": 'auth',
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled": 'auth',
    'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.': 'auth',
    'remote: Repository not found.\nfatal: repository not found': 'not-found',
    "fatal: '/yok/depo.git' does not appear to be a git repository": 'not-found',
    "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com": 'offline',
    'ssh: Could not resolve hostname github.com: Temporary failure in name resolution': 'offline',
    "fatal: unable to access 'https://x/': Failed to connect to x port 443: Connection refused": 'offline',
    ' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs': 'rejected',
    'error: Your local changes to the following files would be overwritten by merge:': 'overwrite',
    "fatal: Unable to create '/k/.git/index.lock': File exists.": 'locked',
    'fatal: refusing to merge unrelated histories': 'unrelated',
    'bilinmeyen bir şey': 'error',
  };
  for (const [stderr, kind] of Object.entries(cases)) assert.equal(classifyGitError(stderr), kind, stderr);
  assert.equal(classifyGitError('', { timedOut: true }), 'timeout');
});

test('sonuç iletileri ve ayrıntı kısaltma', () => {
  assert.equal(describeResult({ outcome: 'up-to-date' }), 'Her şey güncel.');
  assert.equal(describeResult({ outcome: 'synced', pushed: 2 }), 'Eşitlendi: 2 kayıt gönderildi.');
  assert.equal(describeResult({ outcome: 'synced', pulled: 1, pushed: 3, files: ['a.md', 'b.md'] }), 'Eşitlendi: 1 kayıt alındı (2 dosya güncellendi), 3 kayıt gönderildi.');
  assert.match(describeResult({ outcome: 'conflict', conflicts: [1, 2] }), /^Çakışma: 2 dosya/);
  assert.match(describeResult({ outcome: 'no-git' }), /git-scm\.com/);
  assert.match(describeResult({ outcome: 'offline', committed: 2 }), /ulaşılamadı.*2 dosya yerelde kaydedildi/);
  assert.match(describeResult({ outcome: 'auth' }), /Kimlik doğrulanamadı/);
  assert.match(describeResult({ outcome: 'baska-bir-sey' }), /Git hata verdi/);
  assert.equal(shortenStderr('hint: şunu dene\n\nfatal: olmadı  \nhint: bunu da\n'), 'fatal: olmadı');
  assert.equal(shortenStderr('x'.repeat(50), 10), 'x'.repeat(10) + '…');
});

test('varsayılan .gitignore yalnız geçmişi ve çöpü dışlar', () => {
  const lines = DEFAULT_GITIGNORE.split('\n');
  assert.ok(lines.includes('.defter/history/') && lines.includes('.trash/') && lines.includes('.DS_Store'));
  assert.ok(!lines.some((l) => /^\.defter\/?$|plugins|snippets|bookmarks|workspaces/.test(l)));
});
