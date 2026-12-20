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
- **Graf görünümü** (Ctrl+Shift+G): sürükle, tekerlekle yakınlaştır, düğüme tıklayıp notu aç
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
| Alt+← / Alt+→ | Geri / ileri |
| Ctrl+Tıklama / Ctrl+Enter | Editörde imlecin altındaki bağlantıyı aç |

macOS'ta Ctrl yerine Cmd.

## Yapı

```
shared/links.js        Bağlantı ayrıştırma, çözümleme, yeniden yazma (ana süreç + arayüz ortak)
shared/search.js       Arama sorgusu ayrıştırma ve eşleştirme
electron/main.js       Pencere, IPC, vault-file:// protokolü
electron/vault.js      Dosya işlemleri, yeniden adlandırma, dosya izleyici
electron/vault-index.js  Bellekteki indeks: geri bağlantılar, arama, graf
electron/preload.cjs   Arayüze açılan API (window.api)
src/main.ts            Arayüz durumu ve bağlama
src/editor.ts          CodeMirror kurulumu, wikilink süsleme ve tamamlama
src/live.ts            Canlı önizleme (sözdizimi ağacından CodeMirror süslemeleri)
src/preview.ts         markdown-it ile önizleme
src/callouts.ts        Bilgi kutusu türleri
src/rich.ts            Matematik (KaTeX) ve diyagram (Mermaid) çizimi
src/graph.ts           d3-force + canvas graf
src/ui.ts              Pencereler, hızlı geçiş, bağlam menüsü, bildirimler
src/icons.ts           İkon seti
```

Bağlantı çözümleme kuralı: tam yol → kaynak nota göre göreli yol → dosya adı → takma ad.
Karşılaştırma büyük/küçük harfe duyarsızdır ve Türkçe İ/I/ı/i harflerini eş sayar. Aynı adda birden
çok not varsa önce bağlantının bulunduğu klasördeki, sonra köke en yakın olan seçilir.

## Bilinçli olarak yok

Eklenti sistemi, ikiden fazla bölme ve mobil sürüm.
