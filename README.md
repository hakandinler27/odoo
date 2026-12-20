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
- **Görünümler:** yalnız editör, yan yana (önizleme editörü izler), yalnız okuma (Ctrl+E ile sırayla)
- **Arayüz:** açık/koyu tema, genişliği ayarlanabilen ve gizlenebilen yan paneller, ileri/geri gezinme,
  kelime sayacı, dosya ağacında sürükle-bırak ile taşıma
- **Bağlantılar:** `[[Not]]`, `[[Not|takma ad]]`, `[[Not#Başlık]]`, `[[klasör/Not]]`;
  `[[` yazınca otomatik tamamlama; olmayan nota tıklayınca not oluşturulur
- **Geri bağlantılar** ve giden bağlantılar paneli
- **Yeniden adlandırma/taşıma** sırasında o nota işaret eden bağlantılar güncellenir
- **Etiketler:** `#etiket`, `#iç/içe`; tıklayınca arama
- **Arama:** tüm notlarda tam metin (Ctrl+Shift+F), hızlı geçiş (Ctrl+O)
- **Graf görünümü** (Ctrl+Shift+G): sürükle, tekerlekle yakınlaştır, düğüme tıklayıp notu aç
- **Günlük not** (Ctrl+Shift+D): `Günlük/YYYY-AA-GG.md`
- **Görseller:** `![[resim.png]]` ve `![](göreli/yol.png)`
- **Görev listeleri:** `- [ ]` / `- [x]`; önizlemede kutuya tıklayınca dosyada işaretlenir
- Dosyalar dışarıdan değişirse (başka editör, eşitleme) uygulama kendini günceller
- Silinen dosyalar işletim sisteminin çöp kutusuna gider

### Kısayollar

| Kısayol | İşlev |
| --- | --- |
| Ctrl+O / Ctrl+P | Hızlı geçiş (eşleşme yoksa Enter ile not oluşturur) |
| Ctrl+N | Yeni not |
| Ctrl+E | Görünüm değiştir |
| Ctrl+Shift+F | Notlarda ara |
| Ctrl+Shift+G | Graf |
| Ctrl+Shift+D | Bugünün notu |
| Alt+← / Alt+→ | Geri / ileri |
| Ctrl+Tıklama / Ctrl+Enter | Editörde imlecin altındaki bağlantıyı aç |

macOS'ta Ctrl yerine Cmd.

## Yapı

```
shared/links.js        Bağlantı ayrıştırma, çözümleme, yeniden yazma (ana süreç + arayüz ortak)
electron/main.js       Pencere, IPC, vault-file:// protokolü
electron/vault.js      Dosya işlemleri, yeniden adlandırma, dosya izleyici
electron/vault-index.js  Bellekteki indeks: geri bağlantılar, arama, graf
electron/preload.cjs   Arayüze açılan API (window.api)
src/main.ts            Arayüz durumu ve bağlama
src/editor.ts          CodeMirror kurulumu, wikilink süsleme ve tamamlama
src/preview.ts         markdown-it ile önizleme
src/graph.ts           d3-force + canvas graf
src/ui.ts              Pencereler, hızlı geçiş, bağlam menüsü, bildirimler
src/icons.ts           İkon seti
```

Bağlantı çözümleme kuralı: tam yol → kaynak nota göre göreli yol → dosya adı. Aynı adda birden
çok not varsa önce bağlantının bulunduğu klasördeki, sonra köke en yakın olan seçilir.

## Bilinçli olarak yok

Eklenti sistemi, sekmeler, canlı önizleme (satır içi işlenmiş Markdown), not gömme (`![[Not]]`
bağlantı olarak gösterilir) ve mobil sürüm.
