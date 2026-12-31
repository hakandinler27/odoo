# Onedaisy Note

Kişisel kullanım için, Obsidian tarzı bağlantılı not uygulaması. Notlar seçtiğin klasörde düz
`.md` dosyaları olarak durur; uygulama yalnızca bu dosyaları düzenler ve bellekte bir indeks tutar.
Veritabanı ya da özel biçim yoktur, klasörü Git / Syncthing / bulut klasörüyle eşitleyebilirsin.

## Çalıştırma

Node.js 20+ gerekir.

```bash
npm install
npm start        # arayüzü derler ve uygulamayı açar
npm run dev      # geliştirme: Vite sunucusu + Electron (arayüz değişiklikleri anında yansır)
npm test         # bağlantı mantığı ve kasa işlemleri için birim testleri
npm run typecheck
```

İlk açılışta bir "kasa" klasörü seçersin; seçim hatırlanır. Sol üstteki kasa adına tıklayarak
değiştirebilirsin. `DEFTER_VAULT=/yol/klasör npm start` ile de kasa verilebilir.

## Windows kurulum paketi (.exe)

Windows'ta:

```bash
npm install
npm run dist:win
```

Kurulum dosyası `release/Onedaisy-Note-Setup-<sürüm>.exe` olarak oluşur. Kurulum klasörü seçilebilir,
masaüstü ve Başlat menüsü kısayolu eklenir, "Program ekle/kaldır" üzerinden kaldırılır.

Bilgisayarında derlemek istemezsen GitHub'da **Actions → Windows kurulum paketi → Run workflow**
ile derleyip çıkan `Onedaisy-Note-Setup` dosyasını indirebilirsin (bu yol hiçbir şey yayınlamaz).
Yayınlanmış sürümlerin kurulum dosyası şuradadır:
<https://github.com/hakandinler27/odoo/releases/latest>

Yayınlanan paket 0.3.2'den beri imzalıdır (Veritem Technology Ltd). Yeni bir sürümde Windows SmartScreen
bir süre yine uyarabilir. GitHub Actions'ta ya da imza aracı olmayan bir bilgisayarda derlenen paket imzasızdır. Linux/macOS'tan Windows paketi derlemek wine gerektirir.

## Güncellemeler ve sürüm yayınlama

Kurulu Windows uygulaması kendini günceller. Açılıştan birkaç saniye sonra ve ardından dört saatte
bir, bu deponun **herkese açık GitHub sürümlerine** (`releases/latest` içindeki `latest.yml`) bakar;
güncelleme için başka bir sunucuya bağlanmaz, notlarından hiçbir şey göndermez. Yeni sürüm varsa arka planda indirir,
bildirim gösterir ("Şimdi yeniden başlat") ve uygulama kapanırken ya da pencere arka plana çekilince sessizce kurar. **Ayarlar →
Hakkında / Güncelleme** bölümünde geçerli sürüm, "Güncellemeleri denetle" düğmesi ve
"Güncellemeleri kendiliğinden indir" anahtarı vardır (kapalıysa yalnızca haber verilir, indirme
elle başlatılır). Komut paletinde de "Güncellemeleri denetle" bulunur. Bağlantı yokken ya da henüz
sürüm yayınlanmamışken yalnızca durum satırı değişir; pencere açılmaz.

Sınırı bilmekte yarar var: uygulama, indirilen güncellemenin yayıncı imzasını
denetlemez. Doğrulama, dosyanın `latest.yml` içindeki SHA-512 özetiyle karşılaştırılmasından
ibarettir; ikisi de HTTPS üzerinden GitHub'dan gelir. Yani güvenlik, bu GitHub deposuna kimin
sürüm yükleyebildiğine bağlıdır. `npm start` / `npm run dev` ile ve Windows dışında güncelleme
denetimi yapılmaz.

Yeni sürüm yayınlamak için:

1. `package.json` içindeki `version` alanını yükselt (ör. `0.1.0` → `0.2.0`), `npm install` ile
   `package-lock.json`'ı eşitle ve değişikliği ana dala işle.
2. İmza aracının bulunduğu bilgisayarda derle: `NOTE_MUST_SIGN=1 npm run dist:win`
   (`NOTE_SIGN_SCRIPT` imza betiğini gösterir). Program, kaldırıcı ve
   kurulum derleme sırasında imzalanır (`build/sign-ms.cjs`).
3. Üç dosyayı birlikte yayınla:
   `gh release create v0.2.0 release/Onedaisy-Note-Setup-0.2.0.exe release/Onedaisy-Note-Setup-0.2.0.exe.blockmap release/latest.yml --title v0.2.0`

Kurulum dosyası sonradan imzalanmaz ya da değiştirilmez: `latest.yml` içindeki özet tutmaz ve güncelleme
durur. **Android APK** iş akışı yeni etikette kendiliğinden çalışır ve APK'yı bu sürüme ekler. Güncelleme yalnızca daha yüksek
sürüm numarasına yapılır; taslak ve ön sürüm (pre-release) olarak işaretlenen sürümler görülmez.

## Özellikler

- **Editör:** CodeMirror 6, Markdown renklendirme, otomatik kaydetme, bul/değiştir (Ctrl+F)
- **Canlı önizleme (varsayılan):** yazarken işlenmiş görünüm; imlecin bulunduğu satır ham Markdown
  olarak açılır. Başlık, kalın/italik, satır içi kod, bağlantılar, görev kutuları, alıntı, madde
  işaretleri, yatay çizgi, görseller ve tablolar yerinde gösterilir.
- **Tablo düzenleme:** canlı önizlemede hücreye tıklayıp yerinde yaz. Tab / Shift+Tab hücreler
  arasında gezer (son hücrede yeni satır ekler), Enter aşağı iner, Esc çıkar. Üzerine gelince çıkan
  araç çubuğu ya da sağ tık ile satır/sütun ekle-sil ve hizala; “kaynak” düğmesi ham Markdown'ı açar.
- **Katlama:** başlıkların ve çok satırlı liste öğelerinin yanında üzerine gelince çıkan oka
  tıklayınca içerik katlanır (Ctrl+Shift+[ / ]; komut paleti → “Tümünü katla / aç”).
- **`/` menüsü:** satır başında ya da boşluktan sonra `/` yazınca blok ekleme menüsü açılır; Türkçe ya
  da İngilizce adla süzülür (`/baslik 2`, `/todo`, `/code`): başlık, liste, görev, tablo, bilgi kutusu,
  kod, matematik, mermaid, ayırıcı, alıntı, not bağlantısı, görsel, tarih/saat, şablon, tablo görünümü.
  Esc yazılanı olduğu gibi bırakır; kod, matematik, adres, yol ve frontmatter içinde açılmaz.
- **Blok tutamacı:** bloğun üstüne gelince solda beliren ⠿ sürüklenince blok taşınır (başlık bölümüyle,
  liste öğesi alt öğeleriyle); tıklayınca dönüştür, çoğalt, taşı, bağlantısını kopyala, yakınlaş, sil.
  Klavyeyle: komut paleti → “Blok menüsü”. Her işlem tek geri alma adımıdır. Dokunmatikte yoktur.
- **Anahat düzenleme:** listede Alt+↑/↓ öğeyi alt öğeleriyle taşır, Tab / Shift+Tab düzeyini değiştirir;
  numaralar kendiliğinden düzelir. Ctrl+. imlecin olduğu öğeye ya da başlık bölümüne yakınlaşır (gerisi
  yalnız görünümde gizlenir, not her zaman bütün olarak kaydedilir); üstteki yoldan geri dönülür.
- **Seçim çubuğu:** canlı önizlemede metin seçince kalın (Ctrl+B), italik, üstü çizili, vurgu, kod,
  bağlantı. Aynı biçimler komut paletinde de vardır.
- **Odak modu ve daktilo kaydırması:** yalnız yazılan paragraf parlak kalır ve paneller gizlenir;
  imleç satırı ekranın ortasında tutulur. Komut paletinden ya da Ayarlar → Editör'den.
- **Yazım denetimi:** Türkçe ve İngilizce birlikte; sağ tık öneri gösterir ve sözlüğe ekler. Ayarlar →
  Editör'den açılır (Linux'ta ve sistemde dil paketi yoksa Windows'ta sözlük internetten bir kez iner).
- **Diğer görünümler:** kaynak (ham Markdown), yan yana (önizleme editörü izler), yalnız okuma
  (Ctrl+E ile sırayla). Görünüm bölmeye özgüdür: bir bölmede yazarken ötekinde okunabilir.
- **Sekmeler:** Ctrl+T yeni sekme, Ctrl+W kapat, Ctrl+Tab geçiş; dosyaya Ctrl+tıklama ya da orta
  tuş yeni sekmede açar. Her sekmenin geri alma geçmişi ve ileri/geri geçmişi ayrıdır; açık sekmeler
  bir sonraki açılışta geri gelir. Bir not bir bölmede en çok bir sekmede açık olur. Sekmeler
  sürüklenerek sıralanır.
- **Arayüz:** açık/koyu tema, genişliği ayarlanabilen ve gizlenebilen yan paneller, ileri/geri gezinme,
  kelime sayacı, dosya ağacında sürükle-bırak ile taşıma
- **Bağlantılar:** `[[Not]]`, `[[Not|takma ad]]`, `[[Not#Başlık]]`, `[[klasör/Not]]`;
  `[[` yazınca otomatik tamamlama; olmayan nota tıklayınca not oluşturulur
- **Not gömme:** `![[Not]]` notun tamamını, `![[Not#Başlık]]` yalnızca o bölümü yerinde gösterir
  (canlı önizlemede ve okuma görünümünde). `[[Not#Başlık]]` bağlantısı o başlığa gider.
- **Blok bağlantıları:** bir paragrafın ya da liste öğesinin sonuna `^kimlik` yazınca
  `[[Not#^kimlik]]` o bloğa gider, `![[Not#^kimlik]]` yalnızca o bloğu gömer. Komut paletindeki
  “Blok bağlantısını kopyala” imlecin bulunduğu bloğa kimlik ekler ve bağlantıyı panoya alır. Tablo,
  kod ve matematik bloğunda kimlik bloğun altına, ayrı satıra yazılır.
- **Bilgi kutuları (callout):** `> [!note] Başlık` ile başlayan alıntılar renkli kutu olur
  (`note`, `tip`, `info`, `warning`, `danger`, `success`, `question`, `example`, `quote`…).
  `[!tip]-` kapalı, `[!tip]+` açık katlanabilir kutu yapar (okuma görünümünde ve canlı önizlemede).
- **Matematik:** `$E = mc^2$` satır içinde, `$$ … $$` ayrı blok olarak KaTeX ile işlenir
  (`5$ ile 10$` gibi tutarlar formül sayılmaz).
- **Diyagramlar:** ` ```mermaid ` kod blokları Mermaid ile çizilir (akış şeması, sıra diyagramı,
  Gantt…). Canlı önizlemede formül ya da diyagrama tıklayınca kaynağı açılır.
- **Bölmeler:** çalışma alanı istenen yerden sağa ya da aşağı bölünür; bölmeler iç içe bölünerek bir
  ağaç oluşturur. Her bölmenin kendi sekme çubuğu, sekmeleri (not, canvas, ek dosya ya da boş), geri/ileri
  geçmişi, görünüm düğmeleri ve kaydı vardır (bölme başlığındaki düğme ya da ⋯ menüsü, sekmede sağ tık →
  “Sağa böl / Aşağı böl”, komut paleti). Sekme başka bir bölmenin sekme çubuğuna sürüklenince oraya taşınır;
  bir bölmenin kenarına bırakılınca orada yeni bir bölme açar. Bölmeler arasındaki çizgi sürüklenerek
  boyutlar ayarlanır. Bir bölmenin son sekmesi kapanınca bölme de kapanır (son bölme boş kalır).
  “Yan bölmede aç” (sağ tık) ve bağlantıya Alt+tık, dosyayı sağdaki bölmede yeni sekmede açar; sağda
  bölme yoksa bölme sağa bölünür. Bağlantılar bulundukları bölmede açılır (Ctrl+tık: o bölmede yeni
  sekme). Aynı not birkaç bölmede açık olabilir, yazılanlar anında ötekilere yansır; bir canvas aynı
  anda tek bölmede açık olur (başka yerden açılınca o bölme öne gelir). Komut paleti, dışa aktarma,
  özellikler, katlama, sağ panel (ana hat, geri bağlantılar) ve durum çubuğu etkin (en son tıklanan)
  bölmeyi izler; F6 / Shift+F6 bölmeler arasında gezer. Bölme ağacı, boyutlar ve her bölmenin
  sekmeleri oturumla ve çalışma alanlarıyla saklanır; eski sürümün kaydı (ana sekmeler + yan bölmeler)
  ana bölme ve sağına dizilmiş bölmeler olarak açılır.
- **Yeni pencere:** bir not (ya da canvas / ek dosya) aynı kasada ayrı bir pencerede açılır (dosya
  ağacında ya da sekmede sağ tık → “Yeni pencerede aç”, bölme menüsü (⋯), komut paleti
  ya da bağlantıya Ctrl+Alt+tık). Ek pencere tam bir uygulama penceresidir (kendi sekmeleri ve
  bölmeleri olur), kenar panelleri kapalı başlar ve ana pencerenin oturumuna (bölmeler, sekmeler,
  panel düzeni) dokunmaz; kendi düzeni saklanmaz. Bir pencerede kaydedilen not ötekinde kendiliğinden
  yenilenir (aynı not iki pencerede aynı anda kaydedilmemişse son kaydeden kazanır). Kasa yalnız ana
  pencereden değiştirilir; kasa değişince ve ana pencere kapanınca ek pencereler kaydedip kapanır.
- **Özellikler (frontmatter):** notun başındaki `---` arasındaki YAML canlı önizlemede bir özellik
  paneli olarak görünür: metin, liste, sayı, onay kutusu, tarih türleri; “Özellik ekle”, tür
  değiştirme, “kaynak” ile ham YAML. `tags` etiketlere eklenir, `aliases` ile nota takma adla
  (`[[Takma Ad]]`) bağlanılır. Tanınmayan karmaşık YAML olduğu gibi korunur.
- **Veritabanı görünümü:** ` ```tablo ` kod bloğu, notları özelliklerine göre canlı bir tablo
  (ya da liste / kart) olarak listeler. Satırlar: `kaynak:` (arama sözdizimi), `sütunlar:`,
  `sırala:`, `grupla:`, `filtre:` (`durum != "bitti" ve öncelik >= 2`), `görünüm:`, `limit:`.
  Hücreye çift tıklayınca değer o notun özelliğine yazılır. Komut paleti → “Tablo görünümü ekle”.
  Aynı blok **pano** (kanban), **takvim** ve **zaman çizelgesi** (Gantt) olarak da gösterilir; kartlar,
  kayıtlar ve çubuklar sürüklenince ilgili notun özelliği güncellenir (bkz. “Veritabanı görünümleri”).
- **PDF, ses, video:** `![[belge.pdf]]`, `![[belge.pdf#page=3]]`, `![[klip.mp4|400]]`,
  `![[ses.mp3]]` yerinde gösterilir/oynatılır. Bu dosyalar ve görseller dosya ağacında görünür ve
  tıklanınca sekmede açılır; editöre yapıştırılır ya da bırakılırsa `Ekler/`e kaydedilir.
- **PDF vurguları:** sekmede açılan PDF'te metin seçilir, aranır (Ctrl+F), dört renkte vurgulanır,
  yorum eklenir ve seçilen yere bağlantı kopyalanır. Vurgular PDF'in yanındaki bir nota yazılır, PDF
  dosyası değişmez. Ayrıntılar: [PDF vurgulama](#pdf-vurgulama).
- **Şifreli notlar:** komut paleti → “Notu şifrele / şifresini kaldır”. Not parolayla (AES-256-GCM)
  şifrelenmiş bir `.md` dosyası olarak durur, boşta kalınca kilitlenir. Ayrıntılar ve sınırlar:
  [Şifreli notlar](#şifreli-notlar).
- **Yer imleri:** not, başlık/blok, klasör, arama ya da canvas yer imlerine eklenir (not başlığındaki
  yıldız, sağ tık, sol paneldeki “Yer imleri” sekmesi). Kasada `.defter/bookmarks.json` içinde durur.
- **Çalışma alanları:** bölme ağacı, açık sekmeler ve görünüm bir adla kaydedilip sonra geri yüklenir
  (Yer imleri sekmesinin altı ya da komut paleti).
- **Dosya ağacı sıralama:** ada, değiştirilme ya da oluşturulma tarihine göre; tümünü daralt/genişlet.
- **Şablonlar:** `Şablonlar/` klasöründeki notlar şablondur. Komut paletinden "Şablon ekle" ya da
  "Şablondan yeni not". `{{title}}`, `{{date}}`, `{{time}}` (ya da `{{başlık}}`, `{{tarih}}`,
  `{{saat}}`) doldurulur. `Şablonlar/Günlük.md` varsa günlük notlar ondan oluşturulur.
- **Komut paleti** (Ctrl+P): tüm komutlar aranabilir bir listede
- **Ana hat:** sağ panelde notun başlıkları; tıklayınca o başlığa gider
- **Görsel yapıştırma / bırakma:** panodan yapıştırılan ya da sürüklenip bırakılan görseller
  `Ekler/` klasörüne kaydedilir ve `![[...]]` olarak eklenir.
  Dosya ağacından editöre sürüklenen not, bağlantı olarak eklenir.
- **Geri bağlantılar** ve giden bağlantılar paneli
- **Yeniden adlandırma/taşıma** sırasında o nota işaret eden bağlantılar güncellenir
- **Etiketler:** `#etiket`, `#iç/içe`; tıklayınca arama
- **Arama:** tüm notlarda tam metin (Ctrl+Shift+F), hızlı geçiş (Ctrl+O). İşleçler:
  `"tam ifade"`, `-hariç`, `tag:etiket` (ya da `#etiket`), `path:klasör`, `file:ad`, `/regex/`, `a OR b`
- **Graf görünümü** (Ctrl+Shift+G): sürükle, tekerlekle yakınlaştır, düğüme tıklayıp notu aç.
  Ayar panelinde yerel graf (yalnız açık notun çevresi), arama işleçleriyle filtre, etiket ve ek
  düğümleri, yetim/olmayan notları gizleme, sorguya göre renk grupları ve kuvvet ayarları vardır.
- **Canvas:** `.canvas` dosyaları (JSON Canvas, Obsidian ile uyumlu) sonsuz bir pano olarak açılır.
  Çift tıkla metin kartı ekle, ağaçtan not sürükle, görsel ya da bağlantı bırak; kartları taşı,
  boyutlandır, renklendir, grupla, kenardaki noktalardan sürükleyerek oklarla bağla. Sürükle:
  kaydır, Shift+sürükle: seç, Ctrl+tekerlek: yakınlaştır, Ctrl+Z geri al. Komut paleti → “Yeni canvas”.
- **Başlık ve blok önerileri:** `[[Not#` yazınca o notun başlıkları, `[[Not#^` yazınca blokları
  önerilir (`[[#` ve `[[^` açık not içindir); kimliği olmayan blok seçilirse kimlik eklenir.
- **Üzerine gelince önizleme:** bir bağlantının üzerinde bekleyince hedef not (ya da bölüm/blok)
  küçük bir kartta görünür.
- **Dipnot, vurgu, yorum:** `metin[^1]` + `[^1]: açıklama`, `==vurgu==`, `%%yalnız editörde görünen
  yorum%%`. Kod blokları dile göre renklendirilir.
- **Etiket paneli:** sol panelde tüm etiketler iç içe ağaç olarak, sayılarıyla; tıklayınca arama.
- **Bağlantısız anmalar:** sağ panelde, açık notun adının (ya da takma adının) bağlantı olmadan
  geçtiği yerler; “Bağla” ile tek tıkla `[[bağlantı]]`ya çevrilir.
- **Dosya kurtarma:** kaydederken notların eski sürümleri `.defter/history/` altında saklanır.
  Komut paleti → “Bu notun eski sürümleri” ile karşılaştırıp geri yükle, “Silinen notları geri
  getir” ile silinmiş bir notu kurtar.
- **İki notu karşılaştırma:** komut paleti → “İki notu karşılaştır…” ya da dosyaya sağ tık →
  “Şununla karşılaştır…”. İki not yan yana, satır satır hizalanır; eklenen, silinen ve değişen
  satırlar renklendirilir, değişen satırda farklı kelimeler ayrıca işaretlenir. “Yalnız farklar”,
  F7 / Shift+F7 ile farklar arasında gezinme, yer değiştirme.
- **PDF ve yazdırma:** komut paleti → “PDF olarak dışa aktar” / “Yazdır”. Gömülü notlar, formüller
  ve diyagramlar çıktıya dahildir; koyu temada bile çıktı açık renklidir.
- **Kart tekrarı:** `#kart` etiketli notlardaki `soru :: cevap` satırlarından aralıklı tekrar
  (FSRS); ayrıntılar aşağıda, “Kart tekrarı” bölümünde.
- **Sunum kipi:** not, `---` satırlarından bölünüp tam ekran slayt olarak gösterilir; ayrıntılar
  aşağıda, “Sunum” bölümünde.
- **Web sitesi olarak dışa aktarma:** kasa (ya da bir bölümü) sunucu gerektirmeyen bir HTML sitesi
  olur; ayrıntılar aşağıda, “Web sitesi olarak dışa aktarma” bölümünde.
- **İçe aktarma:** Notion, Evernote, Joplin, Logseq, Google Keep, Bear ve düz Markdown/HTML; komut
  paleti → “İçe aktar…”. Ayrıntılar “Başka uygulamalardan içe aktarma” bölümünde.
- **Web sayfası kaydetme:** komut paleti → “Web sayfasını kaydet…” sayfadaki asıl yazıyı nota çevirir;
  tarayıcıdan tek tıkla göndermek için “Web'den kaydetme” bölümüne bak.
- **Markdown olarak yapıştırma:** tarayıcıdan kopyalanan biçimli metin Markdown'a çevrilir. Ctrl+Shift+V
  düz metin yapıştırır; kod bloklarında ve özelliklerde hep düz metin kullanılır (Ayarlar → Editör'den kapatılır).
- **Kasa genelinde bul ve değiştir:** Ara sekmesinde “Değiştir”. Sorgudaki tek kelime, `"ifade"`
  ya da `/regex/` (`$1` grupları) değiştirilir; `tag:`, `path:` gibi işleçler yalnız kapsamı
  daraltır. Yazmadan önce her notta neyin değişeceği gösterilir ve notlar tek tek çıkarılabilir.
- **Ayarlar** (Ctrl+,): tema, vurgu rengi, yazı tipi ve boyutu, satır genişliği, satır numaraları,
  yazım denetimi, otomatik kaydetme süresi, ek/şablon/günlük klasörleri ve günlük not biçimi.
- **Dil:** İngilizce ve Türkçe arayüz. Uygulama İngilizce açılır; Türkçe için Settings → Appearance → Dil / Language. Dil değişince pencere yenilenir; notlar,
  klasör adları ve dosya biçimleri değişmez. ` ```tablo ` ve ` ```görevler ` bloklarının İngilizce karşılıkları
  (` ```table-view `, ` ```tasks `, `view: board`…) ile `#card` / `#flashcard` etiketleri her iki dilde de geçerlidir.
- **Özelleştirilebilir kısayollar:** Ayarlar → Kısayollar'da her komutun (eklenti komutları dahil)
  kısayolu değiştirilebilir; çakışmalar gösterilir.
- **CSS parçacıkları:** `.defter/snippets/*.css` dosyaları Ayarlar → CSS parçacıkları'ndan açılıp
  kapatılır.
- **Rastgele not:** komut paleti → “Rastgele not aç”
- **Günlük not** (Ctrl+Shift+D): `Günlük/YYYY-AA-GG.md`
- **Görseller:** `![[resim.png]]` ve `![](göreli/yol.png)`
- **Görev listeleri:** `- [ ]` / `- [x]`; önizlemede kutuya tıklayınca dosyada işaretlenir
- **Görevler:** kasadaki bütün görevler tek panelde (sol üstteki liste düğmesi): gecikmiş, bugün, yaklaşan,
  tarihsiz, tamamlanan; metin, etiket ve klasör süzgeci. Son tarih, öncelik, tekrar ve hatırlatma satıra
  Obsidian Tasks'ın emoji söz dizimiyle yazılır; ` ```görevler ` bloğu süzülmüş listeyi nota gömer.
  Ayrıntılar aşağıda, “Görevler ve takvim” bölümünde.
- **Hatırlatmalar:** ⏰ zamanı gelen görev, pencere ya da uygulama kapalıyken de Windows'ta ve Android'de sistem
  bildirimi olarak gelir; karttan tamamlanır ya da ertelenir.
- **Takvim:** sağ panelde ay görünümü; günlük notu olan günlerde nokta, görevi olan günlerde halka vardır.
  Güne tıklayınca o günün notu açılır, yoksa oluşturulur.
- **Bilgisayar ↔ telefon eşitleme:** notlar, yalnız senin görebildiğin gizli bir GitHub deposu üzerinden
  kendiliğinden eşitlenir; git kurmak gerekmez. Adımlar aşağıda, “Eşitleme (bilgisayar ve telefon)” bölümünde.
- Dosyalar dışarıdan değişirse (başka editör, eşitleme) uygulama kendini günceller
- Silinen dosyalar işletim sisteminin çöp kutusuna gider

### Kısayollar

| Kısayol | İşlev |
| --- | --- |
| Ctrl+O | Hızlı geçiş (eşleşme yoksa Enter ile not oluşturur) |
| Ctrl+P | Komut paleti |
| Ctrl+N | Yeni not |
| Ctrl+E | Görünüm değiştir |
| Ctrl+T / Ctrl+W | Yeni sekme / sekmeyi kapat |
| Ctrl+Tab / Ctrl+Shift+Tab | Sonraki / önceki sekme |
| F6 / Shift+F6 | Sonraki / önceki bölme |
| Ctrl+Shift+F | Notlarda ara |
| Ctrl+Shift+G | Graf |
| Ctrl+Shift+D | Bugünün notu |
| Ctrl+, | Ayarlar |
| Alt+← / Alt+→ | Geri / ileri |
| Alt+↑ / Alt+↓ | Satırı ya da liste öğesini (alt öğeleriyle) taşı |
| Tab / Shift+Tab | Listede düzeyi artır / azalt |
| Ctrl+. | Başlığa / liste öğesine yakınlaş, yeniden basınca çık |
| Ctrl+B | Kalın |
| Ctrl+Tıklama / Ctrl+Enter | Editörde imlecin altındaki bağlantıyı aç |

Hepsi Ayarlar → Kısayollar'dan değiştirilebilir. macOS'ta Ctrl yerine Cmd.

## Veritabanı görünümleri

Bloğun üstündeki düğmelerle görünüm değişir ve seçim blok kaynağına (`görünüm:`) yazılır; gömülü notta,
önizleme kartında ve canvas'ta yalnız geçici olarak değişir.

```
görünüm: pano                             tablo, liste, kart, pano, takvim, zaman
grupla: durum
gruplar: yapılacak, sürüyor, "a, b"       sütun sırası; panoda boş olanlar da görünür
tarih: başlangıç                          takvim ve zaman
bitiş: bitiş                              isteğe bağlı
ölçek: hafta                              zaman: gün, hafta, ay
kapak: kapak                              kart ve panoda görsel: [[resim.png]], yol ya da https adresi
özet: süre toplam, öncelik ortalama       tablonun alt satırı: sayı, toplam, ortalama, en az, en çok
```

- **Pano:** kartı sütuna sürükle, ya da kart odaktayken Shift+← / → (veya karttaki ⇄ düğmesi). “+ Yeni not”
  o değerle not açar, “⋯” sütunun yerini değiştirir, “+ Sütun” yeni sütun ekler. Liste değerli özellikte
  (`kişiler: [Ali, Veli]`) not her değerin sütununda görünür; taşımak yalnız o değeri değiştirir. Klasör ve etiket
  gibi özellik olmayan sütunlara göre gruplanmış pano salt okunurdur.
- **Takvim:** kaydı başka güne sürükle (ay düğmesinin üstünde bekleyince ay değişir) ya da Shift+oklar; boş güne
  tıklamak o tarihle not açar. Sığmayanlar “+N daha” ile açılır, tarihi olmayanlar alttaki “Tarihsiz” kutusundadır.
- **Zaman:** çubuğu sürükle ya da uçlarından çek; klavyeyle Shift+← / → kaydırır, Alt+Shift+← / → bitişi değiştirir.
- Tarihler nottaki biçimiyle yazılır: `2026-01-31`, `2026-01-31T14:30`, `31.01.2026`, `[[2026-01-31]]`.
  Yeni not, satırların çoğunun bulunduğu klasöre açılır; kaynaktaki `tag:` ve filtredeki `=` koşulları da eklenir.
- `grupla:` / `tarih:` yazılmamışsa notlardan tahmin edilir. Özet yalnız tabloda görünen satırları kapsar.
- Dokunmatik ekranda sürüklemek için uzun bas. PDF ve web sitesinde bu görünümler durağan çizilir: takvimde kayıt
  içeren aylar (en çok 12), zaman çizelgesinde bütün aralık.

## Görevler ve takvim

Bir görevin bilgileri satırın içinde durur; dosya düz Markdown kalır ve Obsidian Tasks eklentisiyle uyumludur:

```
- [ ] Faturayı öde #ev ⏰ 2026-12-30 09:00 ⏫ 🔁 her ay 📅 2026-12-31
```

| İşaret | Anlamı |
| --- | --- |
| 📅 `YYYY-AA-GG` | Son tarih |
| ⏳ / 🛫 `YYYY-AA-GG` | Planlanan gün / başlangıç |
| 🔺 ⏫ 🔼 🔽 ⏬ | Öncelik: en yüksek … en düşük |
| 🔁 kural | Tekrar (aşağıda) |
| ⏰ `YYYY-AA-GG SS:DD` | Hatırlatma (Onedaisy Note'a özgü; saat yazılmazsa 09:00) |
| ✅ `YYYY-AA-GG` | Tamamlanma tarihi; kendiliğinden yazılır |

İşaretleri elle yazmak gerekmez: komut paleti → “Görevi düzenle” imleçteki satır için tarih, öncelik, tekrar
ve hatırlatma penceresini açar (görev olmayan satırı göreve çevirir). İmleç satırda değilken işaretler rozet
olarak görünür. Üzerinde hiç işaret olmayan sade görevlere ✅ tarihi eklenmez.

**Tekrar kuralları** Türkçe ya da İngilizce yazılır: `her gün`, `hafta içi`, `3 günde bir`, `her hafta`,
`2 haftada bir salı`, `her pazartesi ve perşembe`, `her ay`, `her ayın 15'i`, `her ayın son günü`,
`her ayın ilk pazartesisi`, `her yıl`, `every week on Monday`… Görev tamamlanınca sonraki tekrar bir üst satıra
eklenir. Yeni tarih görevin eski tarihinden sayılır; sona `bitince` (`when done`) eklenirse tamamlandığı günden
sayılır. Ayın 31'indeki `her ay` kısa aylarda ayın son gününe düşer. Obsidian Tasks yalnız İngilizce kuralları
tanır; iki programı birlikte kullanıyorsan İngilizce yaz. Anlaşılmayan kural kırmızı gösterilir ve yinelenmez.

**Görevler paneli:** satıra tıklamak nota gider, kutu tamamlar, sağ tık tarihi değiştirir. Klavyeyle: oklar,
Enter (git), Boşluk (tamamla), E (düzenle). Kod blokları, `%%yorumlar%%`, şablon klasörü, `.trash` ve `.defter`
sayılmaz; etiket süzgeci görevin kendi satırındaki etiketlere bakar.

**Nota gömme** (komut paleti → “Görev listesi ekle”):

````
```görevler
başlık: Bu hafta
etiket: #iş
tarih: gecikmiş, 7 gün
```
````

Bütün satırlar isteğe bağlıdır: `başlık:`, `ara:` (arama söz dizimi), `klasör:` (`bu not`: yalnız bu not),
`etiket:`, `durum:` (`açık`, `bitti`, `hepsi`), `tarih:` (`gecikmiş`, `bugün`, `yaklaşan`, `tarihsiz`,
`bu hafta`, `7 gün`), `öncelik:` (en az), `grupla:` (`tarih`, `not`, `yok`), `sırala:` (`tarih`, `öncelik`, `not`),
`limit:`.

### Hatırlatmalar

⏰ zamanı gelen görev, uygulama açık olmasa da sistem bildirimi olarak gelir. Bildirime tıklamak notu görevin satırında
açar. Uygulamanın köşesindeki kartta **Aç**, **Tamamla**, **Ertele** (10 dakika, 1 saat, yarın 09:00) ve **Kapat**
vardır; ertelemek satırdaki ⏰ değerini değiştirir, bu yüzden eşitlenen öteki cihazda da geçerlidir. Tekrarlayan
görevlerde erteleme yoktur (sonraki tekrarların saati kayardı). Şifreli notlardaki görevler bildirilmez. Notları
eşitliyorsan hatırlatma iki cihazda da gelir. Ayarlar → Editör → “Test bildirimi gönder” birkaç saniye sonra gerçek bir
bildirim gösterir, gösterilemiyorsa nereye bakılacağını söyler.

**Bilgisayarda (Windows):** pencere kapatılınca Onedaisy Note kapanmaz, saatin yanındaki simgeye çekilir (kapanıştaki gibi
kaydeder ve şifreli notları kilitler). Simgeye tıklamak pencereyi açar; sağ tık menüsünde bugünün notu, yeni not ve **Çık**
vardır. İlk seferinde ne olduğunu anlatan bir pencere çıkar. Bu davranış varsayılan olarak açıktır, çünkü kapalıyken
hatırlatmalar hiç gelmez; Ayarlar → Editör → “Pencere kapanınca arka planda çalış” ile kapatılır, hatırlatmalar
kapatılınca da kendiliğinden kapanır. “Windows ile birlikte başlat” (varsayılan kapalı) bilgisayar açılınca uygulamayı
penceresiz başlatır. Onedaisy Note penceresi öndeyken ve bilgisayar başındaysan yalnız kart gösterilir. Bilgisayar uykudayken ya
da Onedaisy Note çalışmazken kaçanlar (en çok bir haftalık) sonra bir kez bildirilir. Arka plandayken inen güncelleme
kendiliğinden kurulur ve Onedaisy Note yine simge olarak açılır.

**Telefonda (Android):** hatırlatmalar işletim sistemine kurulur; uygulama kapalıyken ve telefon yeniden başlatıldıktan
sonra da gelir, saat dilimi değişince yeni saate taşınır. Bildirim izni ilk hatırlatma eklenince istenir. Bildirimdeki
**Tamamla** uygulamayı açıp görevi tamamlar. Yalnız açık olan kasanın en yakın 200 hatırlatması kuruludur; başka cihazda
eklenen hatırlatma, telefondaki uygulama açılıp not telefona gelince kurulur. Bildirimler gecikiyorsa ya da gelmiyorsa
telefonun pil ayarlarında Onedaisy Note'u “kısıtlanmamış” yap (Samsung, Xiaomi gibi markalar arka plandaki uygulamaları
durdurabilir); uygulamayı sistem ayarlarından “zorla durdurmak” yeniden açılana kadar bütün bildirimleri siler.

**Takvim** (sağ panel): dolu nokta günlük notu, halka o güne düşen açık görevi gösterir (gecikmişse kırmızı).
Ctrl+tık yeni sekmede açar; klavyeyle oklar ve Page Up / Page Down gezer. Komut paletindeki “Önceki / Sonraki
günlük not” var olan günlük notlar arasında gezer. Hafta numaraları Ayarlar → Editör'den açılır. Takvim, günü
belirleyen bir günlük not biçimi ister (yıl, ay ve gün içermeli).

## PDF vurgulama

Dosya ağacından ya da `[[belge.pdf#page=3]]` bağlantısından açılan PDF, uygulamayla gelen PDF.js ile
gösterilir (ağa bağlanmaz; ilk PDF açılınca yüklenir). Çubukta sayfa numarası, yakınlaştırma
(Ctrl+tekerlek, dokunmatikte iki parmak), arama ve kenar paneli vardır: sayfa küçük resimleri,
içindekiler, vurgu listesi. Nota gömülen `![[belge.pdf#page=3]]` eskisi gibi çalışır.

- **Vurgulama:** metni seç, çıkan kutudan renge tıkla ya da “Yorumla” de. “Seçimin bağlantısını
  kopyala” `[[belge.pdf#page=3&rect=…|belge, s. 3]]` verir; bu bağlantı tam o yere gider.
- **Nerede durur:** PDF'in yanındaki `belge (vurgular).md` notunda. Her vurgu, alıntı metni, sayfa
  bağlantısı, yorum ve blok kimliği (`^v-…`) olan bir bilgi kutusudur; not elle düzenlenebilir, araya
  yazı eklenebilir. PDF'in kendisine hiçbir şey yazılmaz.
- **Gidip gelme:** vurguya tıklayınca not yan bölmede o vurguda açılır; nottaki “Sayfa 3” bağlantısı
  PDF'te aynı yere döner. Sağ tık: renk, yorum, bağlantı, sil.
- **Yeniden adlandırma:** PDF uygulama içinden taşınınca vurgu notu da onunla taşınır ve bağlantıları
  güncellenir. Notu kendin başka yere taşıdıysan notun içindeki `Kaynak:` bağlantısından bulunur.

Sınırlar: taranmış (metin katmanı olmayan) sayfalarda seçim yapılamaz, OCR yoktur; PDF'in kendi içindeki
açıklamalar ve form alanları gösterilmez; PDF uygulama dışında yeniden adlandırılırsa bağ kopar (vurgu
notundaki bağlantıları elle düzeltmek yeter).

## Şifreli notlar

Komut paletinde: “Notu şifrele / şifresini kaldır”, “Yeni şifreli not” (düz metni diske hiç yazılmaz),
“Şifreli notun parolasını değiştir”, “Şifreli notları kilitle”. **Unutulan parola kurtarılamaz**; sıfırlama
ya da yedek anahtar yoktur.

- **Dosya:** notun kendisi `.md` olarak kalır (eşitleme, taşıma ve silme olağan çalışır); içinde kısa bir
  açıklama ve tek satırlık şifreli yük vardır. Anahtar paroladan PBKDF2-SHA256 (600.000 tur) ile türetilir,
  metin AES-256-GCM ile şifrelenir; tuz ve nonce her kayıtta yenilenir, sürüm ve ayarları taşıyan başlık da
  doğrulanır. Biçim `shared/crypt.js` başında anlatılır; Android sürümü aynı kodu kullanır.
- **Kilit:** parola yalnız bellekte (okunamayan bir anahtar nesnesi olarak) tutulur. Not boşta kalınca
  (Ayarlar > Editör, varsayılan 5 dakika), hiçbir sekmede açık olmayınca ve uygulama kapanınca kilitlenir.
  Kaydedilemeyen not kilitlenmez ki yazdıkların kaybolmasın.
- **Kayıt güvenliği:** her kayıt yazılmadan önce geri çözülerek denetlenir ve geçici dosya üzerinden
  değiştirilir; yarıda kalan kayıt eski dosyayı bozmaz. Dosya kurtarmada yalnız şifreli sürümler saklanır.
- **Dışarıda kalanlar:** içeriği aramada, etiketlerde, geri bağlantılarda, grafta, gömmelerde ve önizleme
  kartlarında görünmez; web sitesine girmez, PDF'e aktarılmaz, yazdırılmaz; eklentilere olay ve metin verilmez.

Şifrelemenin **korumadıkları:**

- Şifrelemeden önceki düz metin: git geçmişi, bulut/zip yedekleri, çöp kutusu ve diskin silinmiş alanları.
  `.defter/history` içindekileri silmek şifreleme penceresinde önerilir. Parola değişince eski kopyalar
  eski parolayla açılmayı sürdürür.
- Dosya adı, klasörü, tarihleri ve yaklaşık boyutu; nota gömülen görsel ve ekler (bu yüzden şifreli nota
  dosya yapıştırılamaz).
- Not açıkken: panoya kopyalananlar, ekran görüntüleri, işletim sisteminin takas/uyku dosyası ve çökme
  dökümleri, klavyenin öğrenme özelliği. Etkin eklentiler uygulamayla aynı yetkide çalışır ve ekrandaki metni
  okuyabilir; yalnız güvendiklerini etkinleştir.
- Şifreli notun içindeki bağlantılar, hedef yeniden adlandırılınca güncellenmez.

## Eklentiler

Eklentiler kasanın içinde durur ve kasayla birlikte taşınır:

```
<kasa>/.defter/plugins/<kimlik>/main.js      (+ isteğe bağlı manifest.json ve styles.css)
<kasa>/.defter/plugins/<kimlik>.js           (tek dosyalık eklenti)
```

Sol alttaki yapboz düğmesi (ya da komut paletinde “Eklentiler”) pencereyi açar. Eklentiler
**varsayılan olarak kapalıdır**; her birini elle etkinleştirirsin ve bu seçim kasada değil,
uygulamanın kendi ayarlarında tutulur (başka yerden gelen bir kasa kendi eklentisini açamaz).
“Örnek eklenti oluştur” çalışan bir örnek yazar; dosyayı değiştirdikten sonra “Yeniden yükle” yeter.

Eklenti bir ES modülüdür ve `activate` işlevini dışa aktarır:

```js
export function activate(defter) {
  defter.addCommand({ id: 'selam', name: 'Selam ver', keys: 'Ctrl+Alt+H', run: () => defter.notice('Selam!') });
}
```

| API | İşlev |
| --- | --- |
| `addCommand({ id, name, keys?, run })` | Komut paletine komut (isteğe bağlı kısayol) |
| `registerCodeBlock(dil, (kaynak, el, { path }) => …)` | ` ```dil ` bloklarını kendi içeriğinle çiz |
| `registerPostProcessor((el, { path }) => …)` | Okuma görünümünde işlenen içeriği değiştir |
| `addStatusItem(metin)` / `addPanel(başlık)` | Durum çubuğuna / sağ panele öğe ekle |
| `addStyle(css)` | Stil ekle (`styles.css` kendiliğinden eklenir) |
| `on(olay, fn)` | `note-open`, `note-change`, `note-save`, `vault-change` |
| `vault.notes()` / `read(yol)` / `write(yol, metin)` / `create(yol, metin)` | Notlara erişim |
| `workspace.activePath()` / `open(yol)` | Açık not |
| `editor.getText()` / `getSelection()` / `insert(metin)` | Etkin bölmenin editörü |
| `storage.get(anahtar, varsayılan)` / `set(anahtar, değer)` | Eklentiye özel kalıcı veri |
| `notice(metin)` / `onUnload(fn)` | Bildirim / kapatılırken temizlik |

Eklentinin kaydettiği her şey kapatıldığında geri alınır. Eklenti kodu arayüz sürecinde çalışır:
Node.js'e ve kasa dışındaki dosyalara erişemez, ama kasadaki notları okuyup değiştirebilir.
Bu API Onedaisy Note'a özgüdür. Obsidian topluluk eklentileri için ayrı bir uyumluluk katmanı vardır (aşağıda).

## Obsidian eklentileri (uyumluluk katmanı)

Onedaisy Note, Obsidian topluluk eklentilerinin **bir kısmını** çalıştırabilir. Açık konuşmak gerekirse: tam uyumluluk
mümkün değildir. Obsidian'ın API'si çok geniştir, pek çok eklenti belgelenmemiş iç API'lere, Node/Electron
modüllerine ya da Obsidian'ın kendi arayüz yapısına dayanır. **Birçok eklenti çalışmaz ya da yarım çalışır**;
düzenleyici komutu, durum çubuğu, ayar sekmesi, kod bloğu işleyicisi gibi yaygın API'lerle yetinen küçük
eklentilerin çalışma olasılığı yüksektir.

**Kurulum:** eklentinin yayın dosyalarını (`manifest.json`, `main.js`, varsa `styles.css`) kasada
`.obsidian/plugins/<eklenti-kimliği>/` klasörüne kopyalayın (Obsidian'da kullandığınız kasada zaten oradadır).
Eklentiler penceresinde "Obsidian eklentileri (uyumluluk katmanı)" grubunda görünür. Hepsi **kapalı** gelir;
her eklenti tek tek açılır. Her eklentinin altında bir uyumluluk raporu vardır: eklentinin kullanmaya çalıştığı
ama Onedaisy Note'ta olmayan API üyeleri ("desteklenmiyor: …") orada listelenir. Eklenti ayarları `data.json`
dosyasında, Obsidian'la aynı yerde tutulur.

**Güvenlik:** etkinleştirilen eklentinin kodu uygulama penceresinin yetkileriyle çalışır; açık notlarınızı
okuyabilir, değiştirebilir ve `requestUrl` ile internete (yalnız https) bağlanabilir. Yalnızca güvendiğiniz
eklentileri açın; ilk etkinleştirmede bu uyarı gösterilir. Sınırlar:

- Node ve Electron erişimi yoktur: `require('fs')`, `require('electron')`, `child_process` vb. açık bir hatayla
  reddedilir ve rapora yazılır.
- İçerik güvenlik politikası gevşetilmedi: `eval` / `new Function` kullanan eklentiler çalışmaz, `fetch` ile
  internete doğrudan bağlanılamaz (yalnız `requestUrl`/`request`, ana süreç üzerinden).
- Dosya erişimi ana süreçte doğrulanır: kasanın görünür dosyaları ve eklentinin kendi klasörü; başka eklentinin
  klasörüne, gizli klasörlere ya da kasa dışına çıkılamaz.

| Durum | API |
| --- | --- |
| Destekleniyor | `Plugin` (komutlar, `editorCallback`/`checkCallback`, kısayollar, şerit simgesi, durum çubuğu, ayar sekmesi, `loadData`/`saveData`, `registerEvent`/`registerDomEvent`/`registerInterval`), `Component`, `Events`, `Notice`, `Modal`, `SuggestModal`, `FuzzySuggestModal`, `Menu`, `Setting` ve bileşenleri, `Editor` (imleç, seçim, satır, aralık, `transaction`), `registerEditorExtension` (uygulamanın kendi CodeMirror 6 örnekleriyle), `registerMarkdownCodeBlockProcessor`, `registerMarkdownPostProcessor`, `MarkdownRenderer`, `MarkdownRenderChild`, `Vault` (okuma, yazma, oluşturma, silme, yeniden adlandırma, `process`, olaylar), `vault.adapter`, `MetadataCache` (`getFileCache`, `getFirstLinkpathDest`, `resolvedLinks`, `changed`/`resolved`), `FileManager.processFrontMatter`, `requestUrl`, `normalizePath`, `debounce`, `setIcon`/`addIcon`, `Platform`, DOM yardımcıları (`createEl`, `createDiv`, …) |
| Kısmen | `Workspace` (tek etkin not; `getActiveFile`, `getActiveViewOfType(MarkdownView)`, `openLinkText`, `file-open`/`editor-change`/`layout-change` olayları), `ItemView` (yalnız sağ panelde), `parseYaml`/`stringifyYaml` (YAML alt kümesi: çapa, etiket, çok belgeli akış yok), `moment` (biçimlendirme, ayrıştırma, toplama/çıkarma, `startOf`/`endOf`, karşılaştırma; eklentiler ve saat dilimi veritabanı yok), simgeler (uygulamadaki küme; bilinmeyen ad boş simge), işlenmiş çıktı işleyicileri (bölüm bölüm değil tüm not için bir kez çağrılır; `getSectionInfo` boş döner), `vault.delete` (her zaman çöp kutusuna), Obsidian CSS değişkenleri ve sınıfları (yaygın olanlar eşlenir) |
| Yok | `EditorSuggest`, `AbstractInputSuggest`, `FileView`/`TextFileView` ve özel dosya türleri, bölme ağacı (`getLeaf('split')`, `leftSplit`, `iterateAllLeaves` gerçek yapraklar vermez), `file-menu`/`editor-menu` olayları, üzerine gelince önizleme, `obsidian://` protokol işleyicileri, `removeCommand`, Bases/Canvas API'leri, iç API'ler (`app.internalPlugins`, `app.setting`, `app.commands` dışındaki belgelenmemiş üyeler), Node/Electron modülleri, mobil API'ler |

Olmayan bir üyeye erişen eklenti uygulamayı çökertmez: üye etkisiz bir vekille karşılanır ve eklentinin raporuna
yazılır. Eklenti yine de beklediği gibi davranmayabilir.

## Eşitleme (bilgisayar ve telefon)

Notların, **gizli (private)** bir GitHub deposu üzerinden bilgisayarınla telefonun arasında eşit tutulur.
Ücretsizdir ve git kurmak gerekmez. Bir kez kurulur, sonrası kendiliğindendir.

**1. Bilgisayarda**

1. GitHub hesabın yoksa <https://github.com/signup> adresinden aç.
2. Onedaisy Note'ta **Ayarlar → Eşitleme → Kur** de.
3. **Yeni depo sayfasını aç** bağlantısına bas, **Private** seçili olsun, **Create repository** de.
4. Deftere dön, **Anahtar sayfasını aç** bağlantısına bas ve sayfada şunları yap:
   - **Expiration:** uzun bir süre seç (dolunca Onedaisy Note yenisini ister),
   - **Repository access:** **Only select repositories** → az önce açtığın depoyu seç,
   - **Permissions → Contents:** **Read and write** (başka izin gerekmez),
   - **Generate token** de ve `github_pat_` ile başlayan metni kopyala. GitHub onu yalnız bir kez gösterir.
5. Metni Onedaisy Note'taki kutuya yapıştır. Depo kendiliğinden seçilir; seçilmezse listeden dokun ya da
   `kullanıcı/depo` diye yaz. **Bağlan ve eşitle** de.

**2. Telefonda**

1. Onedaisy Note'u aç, sağ üstteki **⋮ → Şimdi eşitle** de (ya da **⋮ → Ayarlar → Eşitleme**), sonra **Kur**.
2. İlk adımı (yeni depo) atla. **Anahtar sayfasını aç** ile telefon için ikinci bir anahtar oluştur: aynı
   ayarlar, **aynı depo**. (Her cihaza ayrı anahtar, telefon kaybolursa yalnız onunkini iptal etmeni sağlar.)
3. Anahtarı yapıştır, **Bağlan ve eşitle** de. Bilgisayardaki notlar gelir; telefondakiler de depoya eklenir.

İki tarafta da not varken bağlanmak güvenlidir: birleştirilir, hiçbir şey silinmez.

**Ne zaman eşitlenir.** Uygulama açıkken: açılışta, uygulamaya dönünce, düzenlemeyi bıraktıktan birkaç saniye
sonra, birkaç dakikada bir ve bulut düğmesine basınca. Telefonda uygulama kapalıyken eşitlenmez; arka plana alırken
gönderilmeye çalışılır, yarıda kalırsa sonraki açılışta sürer. Bilgisayarı kapatırken de eşitleme beklenmez.
Kendiliğinden eşitleme ayarlardan kapatılabilir.

**İki cihazda aynı not değişirse.** Değişiklikler ayrı satırlardaysa birleştirilir. Aynı satırlardaysa (ve şifreli
notlarda her zaman) iki sürüm de kalır: biri yerinde, öteki yanında `Ad (çakışma tarih).md` olarak. Bir cihazda silinen
not ötekinde düzenlenmişse silinmez. Kart ilerlemesi kart kart birleştirilir.

**Silmeler.** Eşitlemenin sildiği dosyalar kasadaki `.trash/` klasörüne taşınır. Bir eşitleme çok sayıda dosyayı
(20 ve üstü ya da kasanın yarısından çoğunu) silecekse önce sorulur; istersen hepsi geri getirilir.

**Neler eşitlenir.** Aşağıdaki git yöntemiyle aynı: notlar, ekler, yer imleri, çalışma alanları, eklentiler, CSS
parçacıkları, kart ilerlemesi. Eski sürümler (`.defter/history/`), `.trash/` ve uygulama ayarları cihazda kalır.
Bilgisayarda 50 MB'tan, telefonda 20 MB'tan büyük dosyalar, sembolik bağlantılar ve Windows ya da Android'de geçersiz
adlar atlanır; atlananlar ayarlarda listelenir.

**Güvenlik.** Herkese açık depo kabul edilmez ve her eşitlemede yeniden denetlenir. Erişim anahtarı bilgisayarda işletim
sisteminin şifrelemesiyle, telefonda Android Keystore anahtarıyla şifreli saklanır; kasaya, günlüğe ya da yedeğe
yazılmaz ve yalnız `https://api.github.com` adresine gönderilir. Şifreleme olanağı yoksa (anahtarlığı olmayan bir Linux
gibi) saklanmaz, bağlanılamaz. Notların GitHub'da düz metin olarak durduğunu unutma; gizli kalması gerekeni şifreli
not yap. Silinen ve değişen notların eski halleri deponun geçmişinde kalır.

**Anahtarın süresi dolunca** düğme kırmızıya döner: **Ayarlar → Eşitleme → Yenile** ile yeni bir anahtar yapıştır.

## Eşitleme (gelişmiş: git)

Yalnız bilgisayarda, git kullananlar için. Aynı kasada iki yöntem birden çalışmaz: GitHub bağlıyken bu yöntem kapalıdır,
uzak depo adresi yazılıyken GitHub'a bağlanılmaz.

Kasa, git ile bir uzak depoya (ör. özel bir GitHub deposu) eşitlenebilir; böylece notlar birden çok
bilgisayar arasında dolaşır. Ayarlar → Eşitleme → **Gelişmiş: git ile eşitleme** bölümünden kurulur.

Ön koşullar (hepsi uygulamanın dışında yapılır):

- Bilgisayarda **git** kurulu olmalı (<https://git-scm.com>). Windows'ta PATH'te yoksa Git for
  Windows'un olağan kurulum klasörlerine de bakılır. Git bulunamazsa bölüm bunu söyler ve kapalı kalır.
- Bir **uzak depo** (boş bir depo en kolayıdır) ve adresi: `https://…`, `ssh://…` ya da
  `git@sunucu:kullanıcı/depo.git`. Başka biçimler (yerel yol, `http://`, `ext::…`) kabul edilmez.
- **Kimlik doğrulama** git'in kendi düzeniyle çalışıyor olmalı: HTTPS için kimlik yöneticisi
  (Git Credential Manager), SSH için aracıya eklenmiş bir anahtar. Uygulama parola ya da erişim
  anahtarı sormaz, saklamaz; adrese gömülü parolayı da reddeder. Bir uçbirimde `git ls-remote <adres>`
  soru sormadan çalışıyorsa uygulamada da çalışır.

Kurulum: **Depoyu başlat** (`git init`, yoksa `.gitignore`, ilk kayıt) → adresi yazıp **Kaydet** →
**Şimdi eşitle**. İkinci bilgisayarda depoyu `git clone` ile indirip klasörü kasa olarak açmak yeter.
`user.name` / `user.email` hiç ayarlı değilse yalnız o depo için `Onedaisy Note` / `defter@localhost` yazılır.

**Şimdi eşitle** (alt köşedeki düğme, komut paleti ya da ayarlar) sırasıyla şunları yapar:

1. Açık notları kaydeder.
2. Değişiklik varsa hepsini kaydeder (`git add -A`, `git commit`; ileti: `Onedaisy Note: 2026-12-21 14:32 (3 dosya)`).
3. Uzak depoyu getirir (`git fetch`) ve oradaki yeni kayıtları birleştirir (`git merge`; rebase yok).
4. Gönderir (`git push`; ilk seferde izlenen dalı da ayarlar).

Sonuç tek cümleyle bildirilir (güncel / N kayıt gönderildi / N kayıt alındı / çakışma / kimlik
doğrulanamadı / uzak depo yok / sunucuya ulaşılamadı); git'in ham çıktısı ayarlardaki **Ayrıntı**
kutusunda durur. Çekilen değişiklikler açık notlara, dosya ağacına ve indekse hemen yansır.
Alt köşedeki düğme durumu gösterir: dönen ok (sürüyor), nokta (eşitlenmemiş değişiklik var),
kırmızı (hata ya da çakışma). İstenirse 5/10/30/60 dakikada bir ve/veya açılışta kendiliğinden
eşitler (varsayılan kapalı). Yalnız ana pencere eşitler ve aynı anda tek eşitleme çalışır.
Kapanışta eşitleme bilinçli olarak yoktur: kapanırken ağ beklenmez, çakışma da sorulamaz.

**Çakışmalar.** Aynı dosya iki tarafta da değişmişse ve git kendisi birleştiremiyorsa birleştirme
hemen geri alınır: kasa eşitlemeden önceki haliyle kalır, notlara çakışma işaretleri yazılmaz,
hiçbir şey gönderilmez. Açılan pencerede her dosya için seçim yapılır:

- **Benimkini tut** — bu bilgisayardaki sürüm kalır.
- **Uzaktakini al** — uzak depodaki sürüm alınır.
- **İkisini de tut** (varsayılan) — buradaki sürüm yerinde kalır, uzaktaki yanına
  `Ad (çakışma 2026-12-21).md` adıyla yazılır.

**Uygula ve eşitle** birleştirmeyi bu seçimlerle tamamlar ve gönderir; **Vazgeç** hiçbir şeyi
değiştirmez (yarım kalmış bir birleştirme varsa `git merge --abort` ile geri alır). Seçilmeyen
sürüm de kaybolmaz: git geçmişinde durur. Uygulama `reset --hard`, `clean`, `push --force` gibi
yıkıcı komutları hiçbir yerde çalıştırmaz.

**Eşitlenmeyenler.** Uygulamanın yazdığı `.gitignore` şunları dışarıda bırakır: `.defter/history/`
(dosya kurtarmanın eski sürümleri; bilgisayara özeldir), `.defter/sync/`, `.trash/`, `.DS_Store`, `Thumbs.db`,
`desktop.ini`. Eklentiler, CSS parçacıkları, yer imleri ve çalışma alanları
(`.defter/plugins`, `.defter/snippets`, `bookmarks.json`, `workspaces.json`) ve kart ilerlemesi
(`cards.json`) eşitlenir; iki bilgisayarda çalışılan kartlar çakışma sorulmadan kart kart birleştirilir. Kasada zaten
bir `.gitignore` varsa ona dokunulmaz. Pencere düzeni, tema ve öteki ayarlar kasada değil
bilgisayarda durur, eşitlenmez.
## Kart tekrarı

Kartlar notların içinde yazılır ve yalnız `#kart` etiketinin kapsadığı yerde aranır:
`#kart/dil/ingilizce` desteyi de adlandırır, yalın `#kart` “Genel” destesidir. Etiket özelliklerdeyse
(`tags: [kart/dil]`) bütün nota, başlıktaysa o bölüme, paragraftaysa izleyen kartlara, kart
satırının sonundaysa yalnız o karta uygulanır. Kod blokları atlanır.

```
#kart/coğrafya

Fransa’nın başkenti :: Paris
köpek ::: dog

Su kaç derecede kaynar?
?
100 °C (deniz düzeyinde)

Cumhuriyet {{c1::1923}} yılında {{c2::Ankara::şehir}}’da ilan edildi.
```

- `::` tek yönlü, `:::` iki yönlü kart; tek başına `?` (iki yönlü için `??`) satırı çok satırlı
  soruyu çok satırlı cevaptan ayırır; kart boş satırda biter.
- `{{c1::gizli}}` boşluk doldurma: her numara ayrı bir karttır, `{{c1::gizli::ipucu}}` ipucu gösterir.
- Şeritteki kart düğmesi (kasada `#kart` varsa görünür) ya da komut paleti → “Kart tekrarı”.
  Boşluk cevabı açar; 1–4 Tekrar / Zor / İyi / Kolay (düğmelerde sonraki aralık yazar); Ctrl+Z son
  yanıtı geri alır; K kaynak nota gider; Esc geri döner.
- Günlük yeni kart sınırı bütün desteler için ortaktır; hedef hatırlama oranı aralıkları belirler.
  Gün 04.00'te döner. “İstatistik” sekmesinde seri, başarı oranı, son 30 gün ve gelecek 14 gün.
- İlerleme notlara değil `.defter/cards.json` dosyasına yazılır ve kartın sorusuna bağlıdır: notu
  taşımak, yeniden adlandırmak ya da başka yerini düzenlemek onu etkilemez; soru biraz düzeltilirse
  (cevap aynıysa) ilerleme yeni metne geçer. Silinen kartların kaydı dosyada kalır: kart geri
  gelirse kaldığı yerden sürer.

Sınırlar: `{{c1::…}}` notun kendi görünümünde ve dışa aktarılan sitede olduğu gibi yazılı kalır; çok
satırlı `$$` blokları içinde boşluk desteklenmez.

## Sunum

Komut paleti → “Sunum: notu slayt olarak göster” ya da “Sunum: imlecin olduğu slayttan başlat”.
Slaytlar `---` satırlarından ayrılır (özellikler bloğu ve kod içindekiler sayılmaz), tema uygulamayı
izler, sığmayan içerik küçültülür.

- → / Boşluk / PageDown ileri, ← / PageUp geri, Home / End, F tam ekran, Esc bitir; slayta tıklamak
  ilerletir, sol kenarına tıklamak geri götürür.
- `not: …` ya da `note: …` ile başlayan paragraf konuşmacı notudur, slaytta görünmez; tek başına
  `not:` satırı slaydın kalanını not yapar. N, notları ve geçen süreyi alt panelde gösterir. (Büyük
  harfli “Not:” sıradan metindir.)
- M, liste maddelerini tek tek gösterir.
- “Sunum: slaytları PDF olarak dışa aktar”: her slayt bir sayfa (16:9, açık renkli, notlar hariç).

Ayrı ekranda sunucu görünümü yoktur: açılan not paneli izleyicilere de görünür.

## Web sitesi olarak dışa aktarma

Komut paleti → “Web sitesi olarak dışa aktar…” ya da sol alttaki küre düğmesi. Uygulama, seçtiğin
klasöre kendi kendine yeten bir site yazar: klasördeki `index.html`'i tarayıcıda açabilir ya da
klasörü herhangi bir durağan barındırmaya (GitHub Pages, Netlify…) yükleyebilirsin. Sunucu, hesap ya
da servis yoktur; site ağdan hiçbir şey yüklemez (CDN yok, yazı tipleri ve stiller klasörün içinde).

**Seçenekler** (kasa başına hatırlanır):

- **Kapsam:** bütün kasa · bir klasör · bir aramaya uyan notlar (Ara sekmesindeki sorgu dili:
  `tag:yayın path:Blog "ifade"`) · yalnız frontmatter'ında `publish: true` (ya da `yayınla: true`)
  olan notlar. `publish: false` olan not hiçbir kapsamda dışa aktarılmaz.
- **Ana sayfa** olacak not (ya da otomatik not listesi), **site başlığı**, **tema** (açık / koyu /
  ziyaretçinin sistemine uy; sitede ayrıca tema düğmesi vardır).
- Graf sayfası, geri bağlantılar ve arama ayrı ayrı açılıp kapatılabilir.

**Çıktı:**

- Her not, kasadaki klasör yapısını izleyen adres dostu bir yolda tek bir HTML sayfasıdır:
  `Projeler/Defter Projesi.md` → `projeler/defter-projesi.html`. Türkçe harfler sadeleştirilir
  (`Çalışma Günlüğü` → `calisma-gunlugu`), çakışan adlar numaralanır, Latin dışı yazılar korunur.
  Bütün bağlantılar görelidir; site `file://` altında ve bir alt dizinde de çalışır.
- `[[Bağlantılar]]` dışa aktarılan sayfalara gider (`#Başlık` ve `#^blok` çapalarıyla). Sitede
  olmayan bir nota giden bağlantı düz, soluk metin olur.
- `![[Not]]`, `![[Not#Başlık]]`, `![[Not#^blok]]` gömmeleri sayfaya yerleştirilir. Dışa aktarılmayan
  bir notun içeriği gömülmez.
- Yalnız notlarda kullanılan görsel, ses, video ve PDF dosyaları `assets/media/` altına kopyalanır.
  İnternetteki görseller (`![](https://…)`) yüklenmez; bağlantıya çevrilir.
- Bilgi kutuları (katlanabilenler `<details>`), dipnotlar, `==vurgu==`, özellik tablosu, kod
  renklendirme, etiketler (her etiketin not listesi sayfası olur: `etiketler/`).
- Matematik KaTeX ile, Mermaid diyagramları SVG olarak dışa aktarma sırasında çizilir (açık ve koyu
  tema için ayrı ayrı); sitede bunun için betik çalışmaz. ` ```tablo ` blokları o andaki satırlarla
  durağan olarak (pano, takvim ve zaman çizelgesi dahil), ` ```görevler ` blokları durağan görev listesi olarak
  yazılır (yalnız dışa aktarılan notlar; tarih süzgeçleri dışa aktarma gününe göredir). Eklenti kod blokları
  düz kod olarak kalır.
- `%%yorumlar%%`, `.defter/` altındaki hiçbir şey ve dışa aktarılmayan notların metni çıktıya girmez.
- Her sayfada: site başlığı, katlanabilir klasör ağacı, klasör yolu, birkaç başlığı olan notlarda
  ana hat, geri bağlantılar (yalnız dışa aktarılan notlardan). Arama, önceden hazırlanmış
  `search.json` üzerinde tarayıcıda çalışır ve Türkçe İ/I/ı/i ayrımına duyarsızdır. Graf sayfasında
  düğüm konumları dışa aktarma sırasında hesaplanır.
- JavaScript kapalıyken de site okunur ve gezilir (arama, tema düğmesi ve grafta
  kaydırma/yakınlaştırma dışında).

**Klasör güvenliği:** Site yalnız boş bir klasöre ya da daha önce Onedaisy Note'un yazdığı bir siteye
(içinde `.defter-site` işaret dosyası olan klasöre) aktarılır; kasanın içine aktarılmaz. İşaret
dosyası yazılan dosyaların listesini tutar. Aynı klasöre yeniden aktarırken yalnız bu listedeki
dosyalar (ve onlardan boşalan dizinler) silinir; klasöre sonradan koyduğun `CNAME`, `.git` gibi
dosyalara dokunulmaz ve üzerlerine yazılmaz. (`.git`, `.gitignore`, `.DS_Store` gibi dosyalar
klasörü “dolu” saymaz; böylece boş bir git deposuna aktarılabilir.) Seçilen klasörün dışına hiçbir
şey yazılmaz. Dışa aktarma iptal edilirse o ana dek yazılan dosyalar listede kalır ve bir sonraki
dışa aktarmada temizlenir.

Sınırlar: canvas dosyaları ve notlara gömülmemiş ekler siteye girmez; tablo bloklarındaki
“bağlantılar / geri bağlantılar” sütunları kasadaki sayıları gösterir.

## Başka uygulamalardan içe aktarma

Komut paleti → **İçe aktar…**. Dosyayı (ya da klasörü) seçince biçim algılanır ve hiçbir şey yazılmadan kaç
not, ek ve etiket geleceği, nelerin aktarılamayacağı gösterilir. Notlar her zaman **yeni bir klasöre**
(`İçe aktarılanlar/…`) eklenir; var olan dosyaya dokunulmaz, iptal edilirse kasada bir şey kalmaz. Klasördeki
“İçe aktarma raporu” notu çevrilemeyen her şeyi listeler.

| Kaynak | Seçilecek dosya | Neler çevrilir |
| --- | --- | --- |
| Notion | “Markdown & CSV” zip'i | Adlardaki kimlikler atılır, bağlantılar düzelir; veritabanları özellikli notlara ve bir `tablo` bloğuna dönüşür |
| Evernote | `.enex` | Biçimler, tablolar, onay kutuları, görevler, ekler, etiketler, tarihler, kaynak adresi (şifreli bölümler hariç) |
| Joplin | `.jex` ya da RAW klasörü | Defterler klasör olur; etiketler, ekler, bağlantılar, yapılacaklar |
| Logseq | Graf klasörü | Günlükler `Günlük/YYYY-AA-GG.md`; `anahtar:: değer` özellikleri, blok başvuruları (`^kimlik`), TODO/DONE, ekler. Sorgular ve beyaz tahtalar çevrilmez, `.org` sayfaları kod bloğunda saklanır |
| Google Keep | Takeout `.zip` | Listeler, etiketler, ekler, arşiv; çöp kutusu isteğe bağlı |
| Bear | `.bear2bk`, `.textbundle`, Markdown | Ekler, çok kelimeli etiketler, notlar arası bağlantılar |
| Başka | `.md` / `.html` dosyaları, klasör ya da zip | Göreli bağlantılar ve ekler |

Arşivler güvenilmez sayılır: klasör dışına çıkan yollar ve gizli dosyalar atlanır, açılmış boyut ve dosya sayısı
sınırlıdır, çalıştırılabilir eklerin adına `.engellendi` eklenir, içe aktarma hiçbir ağ bağlantısı kurmaz.

## Web'den kaydetme

Komut paleti → **Web sayfasını kaydet…** (panodaki adres hazır gelir). Sayfa indirilir, menü ve reklamlar
ayıklanır, sonuç kaydetmeden önce gösterilir; başlık, klasör, etiketler ve Markdown düzenlenebilir, görseller
ekler klasörüne indirilebilir. Notun özelliklerinde kaynak adresi, yazar ve tarih durur.

Yalnız `http`/`https` açılır; yerel ağdaki ve bu bilgisayardaki adresler reddedilir, çerez gönderilmez. Bu yüzden
oturum açmayı gerektiren ve içeriğini betikle oluşturan sayfalar alınamaz; onlarda metni seçip yapıştır.
İndirme sistemin vekil sunucu (proxy) ayarlarını kullanmaz.

Tarayıcıdan göndermek için yeni bir yer imi oluştur ve adresine şunu yaz (kurulu uygulama gerekir):

```js
javascript:(()=>{location.href='defter://clip?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&text='+encodeURIComponent(String(getSelection()).slice(0,2000))})()
```

Yer imine basınca Onedaisy Note öne gelir ve kaydetme penceresi açılır. Bağlantı yalnız pencereyi doldurur: sen düğmeye
basmadan sayfa indirilmez, not yazılmaz (`defter://` bağlantısını herhangi bir site de açtırabilir). Sayfada metin
seçiliyse sayfayı hiç indirmeden yalnız o metni de kaydedebilirsin.

## Mobil (Android)

Aynı arayüz ve aynı not mantığı, [Capacitor](https://capacitorjs.com) kabuğu içinde Android'de de
çalışacak biçimde derlenebilir. **Bu sürüm henüz gerçek bir telefonda çalıştırılmadı**: arayüz
yalnızca masaüstü Chromium'da telefon boyutunda (Pixel 7 öykünmesi, dokunmatik) denendi, APK ise
bu depoda hiç derlenmedi (derleme ortamında Android SDK yoktu). İlk kurulumda pürüz çıkması beklenir.

### APK'yı edinme ve kurma

1. [Son sürümün sayfasından](https://github.com/hakandinler27/odoo/releases/latest) `Onedaisy-Note-Android-<sürüm>.apk`
   dosyasını indir. Yeni `v*` etiketlerinde kendiliğinden eklenir; var olan bir sürüme eklemek için
   **Actions → "Android APK" → Run workflow** ile “etiket” kutusuna `v0.1.0` gibi yaz. Kutu
   boşsa yalnız derlenir ve APK çalıştırma sayfasındaki `Onedaisy-Note-Android` paketinde kalır.
2. APK'yı telefona aktar (kablo, e-posta, bulut…), dosya yöneticisinden dokun ve "bilinmeyen
   kaynaklardan yükleme"ye izin ver. Android 8 (API 26) ve üstü gerekir.
3. Her sürüm aynı gizli anahtarla imzalanır; bu yüzden yeni APK eskisinin üzerine, notlar silinmeden kurulur.
   Uygulamayı **kaldırırsan notlar da silinir** — önce zip olarak dışa aktar.
4. 0.1.0 (“Defter”) ve 0.3.0 başka bir anahtar ve kimlik taşır: yeni uygulama onun yanına ayrı kurulur. Eskisinden
   zip olarak dışa aktar, yenisinde zip'ten içe aktar, sonra eskisini kaldır.

### Android imza anahtarı (bir kez)

Anahtar depoda durmaz. Windows'ta PowerShell ile üretilir ve GitHub'ın depo gizlilerine konur:

```
irm https://raw.githubusercontent.com/hakandinler27/odoo/claude/hopeful-lovelace-odg3ui/scripts/android-key.ps1 | iex
```

Betik anahtarı `Belgeler\Onedaisy-Note-imza` klasörüne yazar ve iki değeri sırayla panoya kopyalar. Depoda **Settings →
Secrets and variables → Actions → New repository secret** ile `ANDROID_KEYSTORE_BASE64` ve
`ANDROID_KEYSTORE_PASSWORD` adlarıyla kaydedilir. **Klasörü yedekle:** anahtar kaybolursa kurulu uygulamalar bir daha
güncellenemez. Anahtar yokken sürüme APK eklenmez, iş akışı hata verir. İmzalama ayrı bir işte yapılır; proje kodu ve
npm paketleri anahtarı görmez.

Kendi bilgisayarında derlemek için Node 24+, JDK 21 ve Android SDK gerekir:

```
npm ci                      # depo kökünde
cd mobile && npm ci
npm run apk                 # www/ derle → cap sync → gradlew assembleDebug
```

Bu, geliştirme anahtarıyla imzalı ayrı bir uygulamadır (`….debug`); dağıtılan APK'nın yerine geçmez.

`npm run dev` (mobile/ içinde) aynı arayüzü tarayıcıda açar; Capacitor yokken notlar tarayıcının
IndexedDB deposunda tutulur. Bu yol yalnızca geliştirme ve deneme içindir.

### Notlar telefonda nerede durur, nasıl taşınır

Kasalar uygulamanın **özel deposunda** (`files/vaults/<kasa adı>/`) durur; depolama izni istenmez,
başka uygulamalar bu klasörü göremez. Telefonda bir klasörü kasa olarak seçmek (SAF) **yoktur**.
Notları taşımanın yolu zip'tir — sol çekmecenin altındaki kasa adına dokununca açılan pencereden:

- **Zip'ten içe aktar**: bilgisayardaki kasa klasörünü zip'le, telefona gönder, burada seç. Yeni bir
  kasa olarak açılır (var olan kasanın üzerine yazmaz).
- **Zip olarak dışa aktar**: kasayı (`.defter/` ve `.trash/` dahil) zip'leyip Android paylaşım
  penceresine verir; Drive'a, e-postaya ya da dosyalara kaydedebilirsin.

Bilgisayarla sürekli eşit tutmak için zip yerine GitHub eşitlemesini kur: “Eşitleme (bilgisayar ve telefon)”
bölümü. Kasa silinirken o kasanın erişim anahtarı ve eşitleme durumu da silinir; GitHub'daki notlar durur.

### Telefonda çalışanlar

Not oluşturma/düzenleme (canlı önizleme, kaynak, okuma), wikilink'ler ve tamamlama, geri
bağlantılar, etiketler, arama, hızlı geçiş, komut paleti, yer imleri, günlük not, şablonlar,
yeniden adlandırınca bağlantıların güncellenmesi, dosya kurtarma (eski sürümler), graf (tek
parmakla sürükleme, iki parmakla yakınlaştırma), canvas (iki parmakla kaydırma/yakınlaştırma),
veritabanı görünümü, kart tekrarı, sunum, görevler ve takvim (hatırlatmalar sistem bildirimi olarak), ayarlar ve temalar, CSS parçacıkları, gömülü görseller/PDF/ses/video.

Dokunmatik düzen: tek sütun; dosya ağacı ve sağ panel kenardan kaydırılarak ya da üst çubuktaki
düğmelerle açılan çekmecelerdir; sekmeler üstteki sayaç düğmesinden açılan listeden değiştirilir;
`⋮` menüsünde komut paleti, hızlı geçiş, arama ve görünüm kipleri vardır; uzun basma sağ tık
menüsünü açar; klavye açıkken üstünde biçim çubuğu (geri al/yinele, kalın, italik, başlık, liste,
görev, `[[`, `#`, girinti) görünür. Android geri tuşu sırayla açık pencereyi, çekmeceyi kapatır,
sonra gezinme geçmişinde geri gider.

### Telefonda olmayanlar

- Yan bölmeler, bölünmüş görünüm ve ek pencereler (menülerden çıkarıldı).
- PDF'e aktarma (slaytlar dahil) ve yazdırma (cihazda "desteklenmiyor" bildirimi verir).
- Otomatik güncelleme: yeni APK'yı elle kurarsın.
- Web sayfası kaydetme ve içe aktarmada klasör seçimi (dosyadan içe aktarma vardır).
- Git ile eşitleme (GitHub eşitlemesi vardır) ve site yayınlama gibi masaüstüne özgü işlemler: çağrılırsa hata vermek yerine
  "mobil sürümde yok" bildirimi gösterir.
- "Sistemde aç / klasörde göster": bunun yerine dosya Android paylaşım penceresine verilir.
- Dosya izleme: uygulama dışından değişen dosya olmaz; yine de uygulamaya dönünce ve kasa
  penceresindeki **Yenile** ile kasa yeniden taranır.
- Eklentiler yalnızca tek dosyalıksa çalışır (kod blob olarak yüklenir, `import './baska.js'`
  çözülmez); eklenti/parçacık klasörünü dosya yöneticisinde açmak yoktur.
- Dosya ağacında sürükle-bırakla taşıma (dokunmatikte HTML5 sürükleme yok): "Yeniden adlandır /
  taşı" kullanılır.
- Çöp kutusu sistemin değil kasanın içindeki `.trash/` klasörüdür.

Bilinen riskler: kenar kaydırma hareketi Android'in hareketle gezinmesiyle çakışabilir (üst
çubuktaki düğmeler her zaman çalışır); klavye açılınca yerleşim ve çentik boşlukları gerçek cihazda
doğrulanmadı; çok büyük kasalarda ilk tarama yavaş olabilir (her dosya köprü üzerinden okunur).

### iOS

Denenmedi. Gerekenler: Xcode kurulu bir Mac, `cd mobile && npm i @capacitor/ios && npx cap add ios`,
ardından Xcode'dan imzalayıp cihaza yüklemek (ücretsiz Apple hesabıyla 7 günde bir yeniden imzalama
gerekir). Kod tarafında `mobile/src/capacitor.ts` aynı eklentileri kullandığı için değişiklik
beklenmez, ama doğrulanmadı.

### Mobil kodun yeri

```
shared/core/           Kasa mantığı (dosya sistemi arayüzü üzerinden; Node'a bağlı değil) + zip
electron/node-fs.js    Masaüstü için dosya sistemi bağdaştırıcısı
src/vault-url.ts       vault-file:// ve eklenti adresleri için tek yardımcı
mobile/android/…/GitHubPlugin.java  GitHub istekleri ve erişim anahtarı (Android Keystore)
src/mobile/            window.api'nin mobil karşılığı, içe aktarma, dokunmatik kabuk, biçim çubuğu, mobile.css
mobile/                Capacitor projesi: kendi package.json'ı, Vite girişi, android/
```

## Yapı

```
shared/links.js        Bağlantı ayrıştırma, çözümleme, yeniden yazma (ana süreç + arayüz ortak)
shared/search.js       Arama sorgusu ayrıştırma ve eşleştirme
electron/main.js       Pencere, IPC, vault-file:// protokolü
electron/vault.js      Dosya işlemleri, yeniden adlandırma, dosya izleyici
electron/vault-index.js  Bellekteki indeks: geri bağlantılar, arama, graf
electron/plugins.js    Eklenti keşfi, defter-plugin:// şeması, örnek eklenti
electron/obsidian.js   Obsidian eklentileri: keşif, main.js sarmalayıcı, data.json, dosya ve ağ köprüsü
shared/obsidian/       Katmanın arayüzden bağımsız kısımları (yol, YAML, moment alt kümesi, konum hesabı, önbellek)
electron/preload.cjs   Arayüze açılan API (window.api)
electron/updater.js    Otomatik güncelleme (electron-updater, GitHub Releases)
shared/update.js       Güncelleme durumu, hata iletileri, etiket/sürüm denetimi
src/update.ts          Ayarlar > Hakkında / Güncelleme, güncelleme bildirimi
scripts/check-tag.js   Yayın etiketi = package.json sürümü denetimi
shared/canvas.js       Canvas (JSON Canvas) modeli
shared/replace.js      Kasa genelinde bul-değiştir kuralları
shared/hotkeys.js      Kısayol tablosu, çakışma ve doğrulama
shared/graph.js        Graf süzme, yerel graf, renk grupları
electron/history.js    Dosya kurtarma (eski sürümler)
electron/snippets.js   CSS parçacıkları
src/main.ts            Arayüz durumu ve bağlama
shared/table.js        Markdown tablosu ayrıştırma/yazma
shared/props.js        Frontmatter için YAML alt kümesi okuyucu/yazıcı
shared/table-view.js   Veritabanı görünümü: tanım, filtre, sıralama, özellik yazma
shared/table-layouts.js  Pano, takvim ve zaman: yerleşim, tarih kaydırma, blok kaynağını düzenleme
shared/media.js        Dosya türleri, MIME, Range ayrıştırma
shared/bookmarks.js, workspaces.js, tree-sort.js  Yer imleri, çalışma alanları, ağaç sıralama
electron/serve.js      Medya dosyaları için Range destekli sunum
electron/data.js       .defter/ altındaki JSON veri dosyaları
shared/panes.js        Bölme ağacı: bölme, kapatma, sekme taşıma, kayıt biçimi, eski kayıtlardan geçiş
src/pane-dom.ts        Bir bölmenin iskeleti (sekme çubuğu, başlık, sahne)
src/canvas.ts          Canvas görünümü
src/table.ts           Canlı önizlemede tablo düzenleme
src/fold.ts            Başlık/liste katlama
shared/blocks.js       Notu bloklara ayırma; taşıma, girinti, numaralandırma, dönüştürme, silme hesapları
shared/slash.js        `/` menüsü: komutlar, ne zaman açılacağı, satıra uygulama
shared/format.js       Seçime kalın/italik/vurgu… uygulama ve kaldırma
src/blocks.ts          Blok ve liste işlemlerini editöre uygulama, liste kısayolları
src/blockhandle.ts     Blok tutamacı (sürükleme, blok menüsü)
src/slash.ts, seltoolbar.ts  `/` menüsü ve seçim çubuğu
src/zoom.ts, zoom-state.ts   Bölüme yakınlaşma ve yol çubuğu
src/focus.ts           Odak modu ve daktilo kaydırması
electron/spell.js      Yazım denetimi dilleri ve sağ tık menüsü
src/props.ts           Özellik paneli
src/tableview.ts       Veritabanı görünümü
src/table-board.ts, table-calendar.ts, table-timeline.ts, table-drag.ts  Pano, takvim, zaman ve sürükleme
shared/tasks.js        Görevler: satır ayrıştırma, tekrar kuralları, süzme, gruplama, hatırlatma zamanı
shared/daily.js        Günlük not adı <-> tarih, takvim ızgarası
src/tasks.ts           Görevler paneli, ```görevler bloğu
shared/reminders.js    Hatırlatmalar: masaüstü zamanlayıcısı, telefona kurulacak bildirimlerin farkı, erteleme
electron/reminders.js  Masaüstü bildirimleri (ana süreç), deneme bildirimi, hatırlatma durumu (userData/reminders.json)
electron/background.js Bildirim alanı simgesi, pencereyi gizleme, Windows ile başlatma
src/reminders.ts       Hatırlatma kartı, telefon izinleri, hatırlatma ayarları
src/task-edit.ts       Görev satırını tamamlama ve düzenleme penceresi, rozetler
src/calendar.ts        Sağ paneldeki takvim
shared/crypt.js        Şifreli not dosyasının biçimi, şifreleme ve çözme (WebCrypto)
src/locked.ts          Şifreli notlar: kilit ekranı, editör, otomatik kilit, parola pencereleri
src/fileview.ts        PDF/ses/video/görsel gömme ve görüntüleyici sekmesi
shared/pdfnotes.js     PDF vurgu notunun biçimi, `#page=…&rect=…` hedefleri, seçim kutularını birleştirme
src/pdfview.ts         PDF görüntüleyici (PDF.js; gerekince yüklenir): seçim, arama, küçük resimler, vurgular
src/pdfnotes.ts        PDF'in vurgu notunu bulma, oluşturma, düzenleme, birlikte taşıma
src/bookmarks.ts, workspaces.ts, tree-tools.ts  Yer imleri, çalışma alanları, ağaç araçları
src/settings.ts        Ayarlar penceresi, kısayollar, CSS parçacıkları
shared/i18n.js, shared/i18n/en/*  Arayüz dili: `L('Türkçe metin')` ve İngilizce sözlük; `node scripts/i18n-scan.js` eksikleri listeler
src/i18n.ts            Dil değiştirme, index.html metinlerinin çevirisi
shared/github/         GitHub eşitleme (iki platform): client.js (REST), engine.js (üç yönlü karşılaştırma, yazma
                       sırası, yarıda kalanı sürdürme), merge.js (satır birleştirme), paths.js (yol güvenliği), service.js
electron/github.js     GitHub eşitleme: masaüstü IPC'si, şifreli anahtar dosyası
src/ghsync.ts          GitHub eşitleme arayüzü (düğme, kurulum, ayarlar) ve ne zaman eşitleneceği
shared/gitsync.js      Git eşitleme: adres doğrulama, durum ayrıştırma, iletiler
electron/gitsync.js    Git eşitleme: git'i çalıştırma, birleştirme, çakışma çözümü
src/gitsync.ts         Git eşitleme arayüzü (düğme, çakışma penceresi, ayarlar bölümü)
shared/cards.js        Kartlar: ayrıştırma, desteler, ilerleme kaydı, birleştirme, istatistik
shared/fsrs.js         Aralıklı tekrar zamanlaması (FSRS-6)
shared/slides.js       Notu slaytlara ve konuşmacı notlarına bölme
shared/fences.js       Satır satır okurken kod ve formül bloklarını izleme
src/cards.ts           Kart tekrarı: desteler, çalışma ekranı, istatistik
src/slides.ts          Sunum kipi ve slayt PDF'i
src/screen.ts          Pencereyi kaplayan ekran (kart tekrarı, sunum)
src/export.ts          PDF dışa aktarma ve yazdırma
shared/site.js         Web sitesi: adresler, yol güvenliği, not seçimi, bağlantı çevirme, işaret dosyası, arama dizini
electron/site.js       Web sitesi: dosyaları seçilen klasöre yazma (site:* IPC)
src/site.ts            Web sitesi: seçenek penceresi ve ilerleme
src/site/              Web sitesi: sayfa üretimi (build.ts), durağan tablo, sitenin stil ve betiği
shared/html.js, html-md.js  HTML ayrıştırma ve Markdown'a çevirme (DOM'suz)
shared/import/         İçe aktarma: arşiv açma ve sınırlar (sources.js), çıktı ve rapor (output.js, index.js), biçimler
shared/clip/           Web sayfası: yazı ayıklama (extract.js), defter:// doğrulama ve not kurma (request.js)
shared/netaddr.js      Herkese açık adres denetimi
electron/importer.js, import-worker.js, worker.js  İçe aktarma IPC'si ve işçi iş parçacığı
electron/clipper.js, safe-fetch.js  Web sayfası indirme (sınırlı, yalnız herkese açık adresler), defter:// işleyicisi
src/importer.ts, clipper.ts, paste.ts  İçe aktarma ve web kaydetme pencereleri, Markdown olarak yapıştırma
shared/diff.js         Satır ve kelime farkı (Myers)
src/compare.ts         İki notu karşılaştırma penceresi
src/replace.ts         Bul-değiştir arayüzü
src/hover.ts           Bağlantı önizleme kartı
src/history.ts         Eski sürümler penceresi
src/tags.ts            Etiket paneli ve bağlantısız anmalar
src/editor.ts          CodeMirror kurulumu, wikilink süsleme ve tamamlama
src/live.ts            Canlı önizleme (sözdizimi ağacından CodeMirror süslemeleri)
src/preview.ts         markdown-it ile önizleme
src/callouts.ts        Bilgi kutusu türleri
src/plugins.ts         Eklenti yöneticisi ve eklenti API'si
src/obsidian/          Obsidian uyumluluk katmanı (obsidian modülü, app, Editor, arayüz sınıfları)
src/rich.ts            Matematik (KaTeX) ve diyagram (Mermaid) çizimi
src/graph.ts           d3-force + canvas graf
src/ui.ts              Pencereler, hızlı geçiş, bağlam menüsü, bildirimler
src/icons.ts           İkon seti
```

Bağlantı çözümleme kuralı: tam yol → kaynak nota göre göreli yol → dosya adı → takma ad.
Karşılaştırma büyük/küçük harfe duyarsızdır ve Türkçe İ/I/ı/i harflerini eş sayar. Aynı adda birden
çok not varsa önce bağlantının bulunduğu klasördeki, sonra köke en yakın olan seçilir.

## Bilinçli olarak yok

Obsidian eklentileriyle tam uyumluluk (yalnız yukarıdaki alt küme) ve iOS sürümü.

Sekmeler pencereler arasında sürüklenmez (ek pencereye “Yeni pencerede aç” ile geçilir) ve ek
pencerelerin konumu ile içeriği oturumlar arasında saklanmaz. Sekme başka bir bölmeye taşınınca geri
alma geçmişi ve imleci korunur, katlanmış bölümleri açılır. Bölme sekmelerini yığın olarak gruplama,
bölmeleri sabitleme ve bağlı (birlikte kayan) bölmeler yoktur.
