# Defter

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

Kurulum dosyası `release/Defter-Kurulum-<sürüm>.exe` olarak oluşur. Kurulum klasörü seçilebilir,
masaüstü ve Başlat menüsü kısayolu eklenir, "Program ekle/kaldır" üzerinden kaldırılır.

Bilgisayarında derlemek istemezsen GitHub'da **Actions → Windows kurulum paketi → Run workflow**
ile derleyip çıkan `Defter-Kurulum` dosyasını indirebilirsin; `v*` etiketi gönderildiğinde de
kendiliğinden çalışır.

Paket imzasızdır; Windows SmartScreen ilk çalıştırmada uyarı gösterir ("Ek bilgi → Yine de
çalıştır"). Linux/macOS'tan Windows paketi derlemek wine gerektirir.

## Özellikler

- **Editör:** CodeMirror 6, Markdown renklendirme, otomatik kaydetme, bul/değiştir (Ctrl+F)
- **Canlı önizleme (varsayılan):** yazarken işlenmiş görünüm; imlecin bulunduğu satır ham Markdown
  olarak açılır. Başlık, kalın/italik, satır içi kod, bağlantılar, görev kutuları, alıntı, madde
  işaretleri, yatay çizgi, görseller ve tablolar yerinde gösterilir. Tabloya tıklayınca düzenlemek
  için ham haline döner; hücre içindeki `[[a|b]]` çizgisi `\|` olarak yazılmalıdır.
- **Diğer görünümler:** kaynak (ham Markdown), yan yana (önizleme editörü izler), yalnız okuma
  (Ctrl+E ile sırayla)
- **Sekmeler:** Ctrl+T yeni sekme, Ctrl+W kapat, Ctrl+Tab geçiş; dosyaya Ctrl+tıklama ya da orta
  tuş yeni sekmede açar. Her sekmenin geri alma geçmişi ve ileri/geri geçmişi ayrıdır; açık sekmeler
  bir sonraki açılışta geri gelir. Bir not en çok bir sekmede açık olur.
- **Arayüz:** açık/koyu tema, genişliği ayarlanabilen ve gizlenebilen yan paneller, ileri/geri gezinme,
  kelime sayacı, dosya ağacında sürükle-bırak ile taşıma
- **Bağlantılar:** `[[Not]]`, `[[Not|takma ad]]`, `[[Not#Başlık]]`, `[[klasör/Not]]`;
  `[[` yazınca otomatik tamamlama; olmayan nota tıklayınca not oluşturulur
- **Not gömme:** `![[Not]]` notun tamamını, `![[Not#Başlık]]` yalnızca o bölümü yerinde gösterir
  (canlı önizlemede ve okuma görünümünde). `[[Not#Başlık]]` bağlantısı o başlığa gider.
- **Blok bağlantıları:** bir paragrafın ya da liste öğesinin sonuna `^kimlik` yazınca
  `[[Not#^kimlik]]` o bloğa gider, `![[Not#^kimlik]]` yalnızca o bloğu gömer. Komut paletindeki
  “Blok bağlantısını kopyala” imlecin bulunduğu bloğa kimlik ekler ve bağlantıyı panoya alır.
- **Bilgi kutuları (callout):** `> [!note] Başlık` ile başlayan alıntılar renkli kutu olur
  (`note`, `tip`, `info`, `warning`, `danger`, `success`, `question`, `example`, `quote`…).
  `[!tip]-` kapalı, `[!tip]+` açık katlanabilir kutu yapar (katlama okuma görünümünde çalışır).
- **Matematik:** `$E = mc^2$` satır içinde, `$$ … $$` ayrı blok olarak KaTeX ile işlenir
  (`5$ ile 10$` gibi tutarlar formül sayılmaz).
- **Diyagramlar:** ` ```mermaid ` kod blokları Mermaid ile çizilir (akış şeması, sıra diyagramı,
  Gantt…). Canlı önizlemede formül ya da diyagrama tıklayınca kaynağı açılır.
- **Yan bölme:** ikinci bir notu ana bölmenin yanında, kendi editöründe açar (üst çubuktaki düğme,
  sağ tık → “Yan bölmede aç” ya da bağlantıya Alt+tık). İki bölme de düzenlenebilir ve ayrı ayrı
  kaydedilir; aynı not iki bölmede açıksa yazılanlar anında ötekine yansır. Yan bölmedeki
  bağlantılar yan bölmede açılır (Ctrl+tık: ana bölmede yeni sekme); bölmeler yer değiştirebilir.
  Sekmeler, görünüm düğmeleri ve sağ panel (ana hat, geri bağlantılar) ana bölmeye aittir.
- **Özellikler (frontmatter):** notun başındaki `---` arasındaki YAML okunur; `tags` etiketlere
  eklenir, `aliases` ile nota takma adla (`[[Takma Ad]]`) bağlanılır ve hızlı geçişte aranır.
  Okuma görünümünde özellik tablosu olarak görünür.
- **Şablonlar:** `Şablonlar/` klasöründeki notlar şablondur. Komut paletinden "Şablon ekle" ya da
  "Şablondan yeni not". `{{title}}`, `{{date}}`, `{{time}}` (ya da `{{başlık}}`, `{{tarih}}`,
  `{{saat}}`) doldurulur. `Şablonlar/Günlük.md` varsa günlük notlar ondan oluşturulur.
- **Komut paleti** (Ctrl+P): tüm komutlar aranabilir bir listede
- **Ana hat:** sağ panelde notun başlıkları; tıklayınca o başlığa gider
- **Görsel yapıştırma / bırakma:** panodan yapıştırılan ya da sürüklenip bırakılan görseller
  `Ekler/` klasörüne kaydedilir ve `![[...]]` olarak eklenir (PDF bağlantı olarak eklenir).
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
- **PDF ve yazdırma:** komut paleti → “PDF olarak dışa aktar” / “Yazdır”. Gömülü notlar, formüller
  ve diyagramlar çıktıya dahildir; koyu temada bile çıktı açık renklidir.
- **Kasa genelinde bul ve değiştir:** Ara sekmesinde “Değiştir”. Sorgudaki tek kelime, `"ifade"`
  ya da `/regex/` (`$1` grupları) değiştirilir; `tag:`, `path:` gibi işleçler yalnız kapsamı
  daraltır. Yazmadan önce her notta neyin değişeceği gösterilir ve notlar tek tek çıkarılabilir.
- **Ayarlar** (Ctrl+,): tema, vurgu rengi, yazı tipi ve boyutu, satır genişliği, satır numaraları,
  yazım denetimi, otomatik kaydetme süresi, ek/şablon/günlük klasörleri ve günlük not biçimi.
- **Özelleştirilebilir kısayollar:** Ayarlar → Kısayollar'da her komutun (eklenti komutları dahil)
  kısayolu değiştirilebilir; çakışmalar gösterilir.
- **CSS parçacıkları:** `.defter/snippets/*.css` dosyaları Ayarlar → CSS parçacıkları'ndan açılıp
  kapatılır.
- **Günlük not** (Ctrl+Shift+D): `Günlük/YYYY-AA-GG.md`
- **Görseller:** `![[resim.png]]` ve `![](göreli/yol.png)`
- **Görev listeleri:** `- [ ]` / `- [x]`; önizlemede kutuya tıklayınca dosyada işaretlenir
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
| Ctrl+Shift+F | Notlarda ara |
| Ctrl+Shift+G | Graf |
| Ctrl+Shift+D | Bugünün notu |
| Ctrl+, | Ayarlar |
| Alt+← / Alt+→ | Geri / ileri |
| Ctrl+Tıklama / Ctrl+Enter | Editörde imlecin altındaki bağlantıyı aç |

Hepsi Ayarlar → Kısayollar'dan değiştirilebilir. macOS'ta Ctrl yerine Cmd.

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
Obsidian eklentileriyle uyumlu değildir; API bu uygulamaya özgüdür.

## Yapı

```
shared/links.js        Bağlantı ayrıştırma, çözümleme, yeniden yazma (ana süreç + arayüz ortak)
shared/search.js       Arama sorgusu ayrıştırma ve eşleştirme
electron/main.js       Pencere, IPC, vault-file:// protokolü
electron/vault.js      Dosya işlemleri, yeniden adlandırma, dosya izleyici
electron/vault-index.js  Bellekteki indeks: geri bağlantılar, arama, graf
electron/plugins.js    Eklenti keşfi, defter-plugin:// şeması, örnek eklenti
electron/preload.cjs   Arayüze açılan API (window.api)
shared/canvas.js       Canvas (JSON Canvas) modeli
shared/replace.js      Kasa genelinde bul-değiştir kuralları
shared/hotkeys.js      Kısayol tablosu, çakışma ve doğrulama
shared/graph.js        Graf süzme, yerel graf, renk grupları
electron/history.js    Dosya kurtarma (eski sürümler)
electron/snippets.js   CSS parçacıkları
src/main.ts            Arayüz durumu ve bağlama
src/canvas.ts          Canvas görünümü
src/settings.ts        Ayarlar penceresi, kısayollar, CSS parçacıkları
src/export.ts          PDF dışa aktarma ve yazdırma
src/replace.ts         Bul-değiştir arayüzü
src/hover.ts           Bağlantı önizleme kartı
src/history.ts         Eski sürümler penceresi
src/tags.ts            Etiket paneli ve bağlantısız anmalar
src/editor.ts          CodeMirror kurulumu, wikilink süsleme ve tamamlama
src/live.ts            Canlı önizleme (sözdizimi ağacından CodeMirror süslemeleri)
src/preview.ts         markdown-it ile önizleme
src/callouts.ts        Bilgi kutusu türleri
src/plugins.ts         Eklenti yöneticisi ve eklenti API'si
src/rich.ts            Matematik (KaTeX) ve diyagram (Mermaid) çizimi
src/graph.ts           d3-force + canvas graf
src/ui.ts              Pencereler, hızlı geçiş, bağlam menüsü, bildirimler
src/icons.ts           İkon seti
```

Bağlantı çözümleme kuralı: tam yol → kaynak nota göre göreli yol → dosya adı → takma ad.
Karşılaştırma büyük/küçük harfe duyarsızdır ve Türkçe İ/I/ı/i harflerini eş sayar. Aynı adda birden
çok not varsa önce bağlantının bulunduğu klasördeki, sonra köke en yakın olan seçilir.

## Bilinçli olarak yok

Obsidian eklentileriyle uyumluluk, ikiden fazla bölme ve mobil sürüm.
