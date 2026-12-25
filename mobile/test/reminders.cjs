// Telefondaki hatırlatmaların uçtan uca sınaması: mobil paket Chromium'da, bildirim eklentisinin sahtesiyle çalışır.
// Çalıştırma e2e.cjs ile aynıdır: `MOBILE_URL=http://localhost:5190/ node test/reminders.cjs`.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = (process.env.MOBILE_OUT || __dirname + '/out') + '/reminders/';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.MOBILE_URL || 'http://localhost:5190/';
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++; };
const two = (n) => String(n).padStart(2, '0');
const stamp = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

/** Sahte eklenti: durumu sayfa yenilense de (uygulama kapansa da) kalsın diye localStorage'da tutar. */
function fake() {
  const read = () => JSON.parse(localStorage.getItem('fake') ?? '{"permission":"prompt","exact":true,"store":{},"shade":[],"asked":0,"labels":null}');
  const s = read();
  const save = () => localStorage.setItem('fake', JSON.stringify(s));
  const f = { s, save, queue: [], action: null, received: null };
  window.fakeN = f;
  const drop = (ids) => (ids.forEach((id) => (delete s.store[id], (s.shade = s.shade.filter((x) => x !== id)))), save());
  window.defterTestNotifications = {
    setup: async (labels) => ((s.labels = labels), save()),
    permission: async () => s.permission,
    request: async () => (s.asked++, (s.permission = 'granted'), save(), s.permission),
    exact: async () => s.exact, openExact: async () => ((s.exact = true), save()), muted: async () => false,
    stored: async () => Object.values(s.store).map(({ id, extra }) => ({ id, extra })),
    shown: async () => s.shade,
    schedule: async (items) => (items.forEach((i) => (s.store[i.id] = i)), save()),
    cancel: async (ids) => drop(ids), clear: async (ids) => drop(ids),
    onAction: (cb) => { f.action = cb; const p = JSON.parse(localStorage.getItem('fakeTap') ?? 'null'); if (p) cb(p); },
    onReceived: (cb) => (f.received = cb),
  };
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addInitScript(() => localStorage.getItem('language') ?? localStorage.setItem('language', 'tr')); // Sınama Türkçe metinlere bakar.
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.addInitScript(fake);
  const start = async () => { await p.goto(URL); await p.waitForSelector('#editor .cm-content'); await p.waitForFunction(() => document.getElementById('note-title').textContent !== ''); await p.waitForTimeout(700); };
  const until = async (fn, m, t = 5000) => { const end = Date.now() + t; while (Date.now() < end) { if (await fn()) return ok(true, m); await p.waitForTimeout(80); } ok(false, m); };
  const titles = () => p.evaluate(() => Object.values(window.fakeN.s.store).map((i) => i.title).sort().join());
  const write = (path, text) => p.evaluate(([a, b]) => window.api.writeNote(a, b), [path, text]);
  const read = (path) => p.evaluate((a) => window.api.readNote(a), path);
  const shot = (n) => p.screenshot({ path: OUT + n + '.png' });
  const hour = 3600_000;

  await start();
  ok((await p.locator('.reminder-ask').count()) === 0 && (await p.evaluate(() => window.fakeN.s.asked)) === 0, 'ilk açılışta izin istenmez');
  await p.evaluate(() => window.api.createNote('Ev.md', ''));
  await write('Ev.md', `# Ev\n\n- [ ] Süt al ⏰ ${stamp(Date.now() + hour)}\n- [ ] Fatura ⏰ ${stamp(Date.now() + 2 * hour)}\n`);
  await p.waitForSelector('.reminder-ask');
  await p.waitForTimeout(250); await shot('1-izin');
  ok((await titles()) === '', 'izin verilmeden bildirim kurulmaz');
  await p.locator('.reminder-ask button', { hasText: 'İzin ver' }).tap();
  await until(async () => (await titles()) === 'Fatura,Süt al', 'izin verilince hatırlatmalar kurulur');
  ok((await p.evaluate(() => window.fakeN.s.labels.done)) === 'Tamamla', 'kanal ve düğme adları');

  await write('Ev.md', `# Ev\n\n- [ ] Süt al ⏰ ${stamp(Date.now() + hour)}\n- [x] Fatura ⏰ ${stamp(Date.now() + 2 * hour)}\n`);
  await until(async () => (await titles()) === 'Süt al', 'tamamlanan görevin bildirimi iptal olur');
  await p.evaluate(() => window.api.remove('Ev.md'));
  await until(async () => (await titles()) === '', 'silinen notun bildirimi iptal olur');

  // Ayarlar
  await p.evaluate(() => window.api.createNote('Ev.md', ''));
  await write('Ev.md', `- [ ] Süt al ⏰ ${stamp(Date.now() + hour)}\n`);
  await until(async () => (await titles()) === 'Süt al', 'yeniden kuruldu');
  await p.evaluate(() => document.getElementById('settings-btn').click());
  await p.locator('.settings-nav button', { hasText: 'Editör' }).click();
  const row = (t) => p.locator('.setting', { has: p.locator('.name', { hasText: t }) });
  ok((await row('arka planda').count()) === 0, 'masaüstü seçenekleri telefonda yok');
  await row('Görev hatırlatmaları').locator('input').uncheck();
  await until(async () => (await titles()) === '', 'ayar kapatılınca hepsi iptal olur');
  await row('Görev hatırlatmaları').locator('input').check();
  await until(async () => (await titles()) === 'Süt al', 'açılınca yeniden kurulur');
  await until(async () => /dakikasında gelir/.test(await row('Bildirim izni').innerText()), 'izin durumu gösterilir');
  await p.evaluate(() => ((window.fakeN.s.exact = false), window.fakeN.save()));
  await p.locator('.reminder-test').tap();
  await until(async () => (await titles()) === 'Deneme bildirimi,Süt al', 'deneme bildirimi kurulur');
  await until(async () => /geciktirebilir/.test(await row('Bildirim izni').innerText()), 'tam zamanlı alarm izni yoksa ipucu verilir');
  await row('Bildirimleri dene').scrollIntoViewIfNeeded(); await shot('2-ayarlar');
  await row('Bildirim izni').locator('button').tap();
  await until(() => p.evaluate(() => Object.values(window.fakeN.s.store).some((i) => i.title === 'Süt al' && i.exact)), 'izin açılınca tam zamanlı kurulur');
  await p.keyboard.press('Escape');

  // Uygulama ekrandayken gelen: yalnız kart kalır
  await write('Ev.md', `- [ ] Çay ⏰ ${stamp(Date.now() + 60_000)}\n`);
  await until(async () => /Çay/.test(await titles()), 'yakın hatırlatma kuruldu');
  await p.waitForFunction(() => Object.values(window.fakeN.s.store).some((i) => i.title === 'Çay' && i.at <= Date.now()), null, { timeout: 70_000 });
  await p.evaluate(() => { const f = window.fakeN; f.s.shade = Object.values(f.s.store).filter((i) => i.title === 'Çay').map((i) => i.id); f.save(); f.received(); });
  await until(async () => (await p.locator('.toast.reminder', { hasText: 'Çay' }).count()) === 1, 'uygulama açıkken kart gösterilir', 20_000);
  await until(async () => !/Çay/.test(await titles()) && (await p.evaluate(() => window.fakeN.s.shade.length)) === 0, 'aynı hatırlatmanın sistem bildirimi kaldırılır');
  await p.waitForTimeout(250); await shot('3-kart');
  await p.locator('.toast.reminder button', { hasText: 'Ertele' }).tap();
  await p.locator('.ctx-menu div', { hasText: '10 dakika' }).tap();
  await until(async () => /Çay/.test(await titles()) && (await p.locator('.toast.reminder').count()) === 0, 'ertelenen yeniden kurulur, kart kapanır');

  // Uygulama kapalıyken gelen bildirimdeki "Tamamla", uygulamayı açıp görevi tamamlar
  const tap = await p.evaluate(() => { const i = Object.values(window.fakeN.s.store).find((x) => x.title === 'Çay'); return { id: i.id, action: 'done', extra: i.extra }; });
  await p.evaluate((t) => localStorage.setItem('fakeTap', JSON.stringify(t)), tap);
  await start();
  await until(async () => /^- \[x\] Çay/.test(await read('Ev.md')), 'bildirimden tamamlama (uygulama kapalıyken)');
  await start(); // Android aynı dokunuşu yeniden verebilir.
  await p.waitForTimeout(500);
  ok(/^- \[x\] Çay/.test(await read('Ev.md')) && (await p.locator('.toast.error').count()) === 0, 'aynı dokunuş ikinci kez işlenmez');

  // Dokununca görev açılır
  await write('Ev.md', `# Ev\n\n\n- [ ] Kapıyı kilitle ⏰ ${stamp(Date.now() + hour)}\n`);
  await until(async () => /Kapıyı/.test(await titles()), 'kuruldu');
  await p.evaluate(() => { const i = Object.values(window.fakeN.s.store).find((x) => x.title === 'Kapıyı kilitle'); window.fakeN.action({ id: i.id, action: 'open', extra: i.extra }); });
  await until(() => p.evaluate(() => document.getElementById('note-title').textContent === 'Ev'), 'bildirime dokununca not açılır');
  await p.evaluate(() => window.fakeN.action({ id: 9, action: 'open', extra: { defter: true, root: 'başka', path: 'x.md', line: 0, raw: '', at: 1 } }));
  await until(async () => (await p.locator('.toast.error', { hasText: 'başka bir kasadan' }).count()) === 1, 'başka kasanın bildirimi açıklanır');

  ok(errors.length === 0, 'konsol hatası yok ' + JSON.stringify(errors));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
