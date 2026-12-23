// GitHub ile eşitleme: src/ghsync.ts, shared/github/, electron/github.js, src/mobile/github.ts.

/** 1 file / 2 files */
const n = (count, one) => `${count} ${one}${Number(count) === 1 ? '' : 's'}`;

/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // ---------- src/ghsync.ts: düğme ve durum ----------
  'Alınıyor… {0} / {1}': 'Downloading… {0} / {1}',
  'Gönderiliyor… {0} / {1}': 'Uploading… {0} / {1}',
  'Bu cihazda erişim anahtarı yok. Anahtarı yeniden yapıştır.': 'There is no access token on this device. Paste the token again.',
  'Henüz eşitlenmedi.': 'Not synced yet.',
  'Son eşitleme: {0}': 'Last sync: {0}',
  'GitHub ile eşitleniyor': 'Syncing with GitHub',
  'Onayın bekleniyor — görmek için tıkla': 'Waiting for your confirmation — click to review',
  'GitHub ile şimdi eşitle': 'Sync with GitHub now',
  'GitHub eşitlemesi: {0}': 'GitHub sync: {0}',

  // Toplu silme sorusu
  'Silme, geri getir': 'Keep and restore',
  'Bu dosyalar silinsin mi?': 'Delete these files?',
  'Bu eşitleme çok sayıda dosyayı silecek. Onları bilerek sildiysen onayla; emin değilsen geri getir. Yanıt verene kadar hiçbir şey silinmez.':
    'This sync would delete many files. Confirm if you deleted them on purpose; restore them if you are not sure. Nothing is deleted until you answer.',
  'Bu cihazdan silinecek ({0}); .trash klasörüne taşınır': 'To be deleted from this device ({0}); moved to the .trash folder',
  'GitHub’dan ve öteki cihazlardan silinecek ({0})': 'To be deleted from GitHub and your other devices ({0})',
  'Evet, sil': 'Yes, delete',

  // Kurulum
  'Erişim anahtarı': 'Access token',
  'kullanıcı/depo': 'user/repository',
  'Depo': 'Repository',
  'Anahtarı kaydet': 'Save token',
  'Bağlan ve eşitle': 'Connect and sync',
  'Depolar okunuyor…': 'Reading repositories…',
  'Bu anahtar hiçbir gizli depoyu görmüyor. Depo adını elle yazabilirsin.': 'This token can’t see any private repositories. You can type the repository name yourself.',
  'Erişim anahtarını yapıştır.': 'Paste the access token.',
  'Yeni bir erişim anahtarı oluştur': 'Create a new access token',
  'Yalnız bu depoya izinli bir erişim anahtarı oluştur': 'Create an access token limited to that repository',
  'Anahtar sayfasını aç': 'Open the token page',
  '“Expiration”: anahtarın süresi. Dolunca yenisi istenir; uzun bir süre seç.': '“Expiration”: how long the token lasts. You’ll be asked for a new one when it runs out, so pick a long period.',
  '“Repository access”: “Only select repositories” seçeneğini işaretle ve not deposunu seç.': '“Repository access”: choose “Only select repositories” and pick your notes repository.',
  '“Permissions” → “Contents”: “Read and write”. Başka izin gerekmez.': '“Permissions” → “Contents”: “Read and write”. No other permission is needed.',
  '“Generate token” düğmesine bas ve github_pat_ ile başlayan metni kopyala; GitHub onu bir kez gösterir.': 'Click “Generate token” and copy the text starting with github_pat_; GitHub shows it only once.',
  'Erişim anahtarını yenile': 'Renew the access token',
  'GitHub ile eşitlemeyi kur': 'Set up GitHub sync',
  'Notların için gizli bir depo aç': 'Create a private repository for your notes',
  'Yeni depo sayfasını aç': 'Open the new repository page',
  '“Private” seçili olsun, kalanına dokunma. İkinci cihazını bağlıyorsan bu adımı atla; ilk cihazdaki depoyu kullan.':
    'Make sure “Private” is selected and leave the rest alone. If you are connecting a second device, skip this step and use the repository from the first one.',
  'Anahtarı buraya yapıştır': 'Paste the token here',
  'Depoyu seç': 'Choose the repository',
  'Anahtar bu bilgisayarda işletim sisteminin şifrelemesiyle saklanır; kasaya yazılmaz ve yalnız api.github.com adresine gönderilir.':
    'The token is stored on this computer using the operating system’s encryption; it is never written to the vault and is only sent to api.github.com.',
  'Anahtar bu cihazda şifreli saklanır; kasaya yazılmaz ve yalnız api.github.com adresine gönderilir.':
    'The token is stored encrypted on this device; it is never written to the vault and is only sent to api.github.com.',

  // Ayarlar > Eşitleme
  'Kur': 'Set up',
  'GitHub ile eşitleme': 'Sync with GitHub',
  'Notların, yalnız senin görebildiğin gizli bir GitHub deposu üzerinden bilgisayarınla telefonun arasında eşit tutulur. Ücretsizdir, git kurmak gerekmez.':
    'Keeps your notes the same on your computer and phone through a private GitHub repository only you can see. It’s free, and git doesn’t need to be installed.',
  'Bağlantıyı kes': 'Disconnect',
  'Ayrıntı': 'Details',
  'Son çakışmalar ({0}): iki sürüm de duruyor': 'Recent conflicts ({0}): both versions are kept',
  'Notun yanındaki “(çakışma …)” kopyasına bak, istediğini birleştir ve kopyayı sil.': 'Look at the “(çakışma …)” copy next to the note, merge what you want and delete the copy.',
  'Eşitlenmeyen dosyalar ({0})': 'Files not synced ({0})',
  'Kendiliğinden eşitle': 'Sync automatically',
  'Uygulama açıkken: açılışta, uygulamaya dönünce, düzenlemeyi bırakınca ve birkaç dakikada bir.': 'While the app is open: at startup, when you return to the app, when you stop editing and every few minutes.',
  'Bu cihazda saklanıyor; kasaya yazılmaz.': 'Stored on this device; never written to the vault.',
  'Süresi doldu. Yeni bir anahtar oluştur.': 'Expired. Create a new token.',
  'Süresi {0} günü doluyor ({1} gün kaldı).': (date, days) => `Expires on ${date} (${n(days, 'day')} left).`,
  'GitHub’da yönet': 'Manage on GitHub',
  'Yenile@@anahtar': 'Renew',
  'Gelişmiş: git ile eşitleme': 'Advanced: sync with git',

  // ---------- src/mobile/github.ts, shared/gitsync.js ----------
  'Bu kasa şu anda eşitleniyor; bitince yeniden dene.': 'This vault is syncing right now; try again when it’s done.',
  'Bu kasa GitHub hesabınla eşitleniyor; git ile eşitleme bu sırada kapalı.': 'This vault syncs through your GitHub account; git sync is off meanwhile.',

  // ---------- shared/github/ ----------
  'Bu, bütün depolarına erişen klasik bir anahtar. Yalnız tek depoya izin veren “fine-grained” bir anahtar oluştur (github_pat_ ile başlar).':
    'This is a classic token with access to all your repositories. Create a “fine-grained” token limited to one repository (it starts with github_pat_).',
  'Bu bir GitHub erişim anahtarına benzemiyor (github_pat_ ile başlamalı).': 'This doesn’t look like a GitHub access token (it should start with github_pat_).',
  'GitHub erişim anahtarını kabul etmedi: süresi dolmuş ya da iptal edilmiş olabilir. Yeni bir anahtar oluşturup yapıştır.':
    'GitHub rejected the access token: it may have expired or been revoked. Create a new token and paste it.',
  'Anahtarın bu depoya yazma izni yok. Anahtarın ayarında “Contents” iznini “Read and write” yap.': 'The token can’t write to this repository. Set its “Contents” permission to “Read and write”.',
  'Depo bulunamadı. Adı denetle ve anahtarı oluştururken bu depoyu seçtiğinden emin ol.': 'Repository not found. Check the name and make sure you selected this repository when creating the token.',
  'Deponun ana dalı bulunamadı. Bağlantıyı kesip yeniden bağlan.': 'The repository’s main branch was not found. Disconnect and connect again.',
  'Depo taşınmış ya da adı değişmiş. Bağlantıyı kesip yeni adla yeniden bağlan.': 'The repository was moved or renamed. Disconnect and connect again with the new name.',
  'Bu depo herkese açık: notlarını internetteki herkes okuyabilirdi. Hiçbir şey gönderilmedi. GitHub’da depoyu gizli (private) yap ya da gizli yeni bir depo aç.':
    'This repository is public: anyone on the internet could read your notes. Nothing was sent. Make the repository private on GitHub or create a new private one.',
  'Bu depo arşivlenmiş; yazılamıyor.': 'This repository is archived and can’t be written to.',
  'Depodaki bir kural kaydı reddetti (korumalı dal). Depo ayarlarından kuralı kaldır.': 'A repository rule rejected the commit (protected branch). Remove the rule in the repository settings.',
  'GitHub’a ulaşılamadı (çevrimdışı olabilirsin). Değişikliklerin bu cihazda duruyor; bağlantı gelince yeniden denenir.':
    'Couldn’t reach GitHub (you may be offline). Your changes are safe on this device; it will try again when you’re back online.',
  'GitHub şu anda yanıt vermiyor; biraz sonra yeniden denenir.': 'GitHub isn’t responding right now; it will try again shortly.',
  'Depo henüz hazır değil; biraz sonra yeniden dene.': 'The repository isn’t ready yet; try again shortly.',
  'Notlar eşitleme sırasında değişti; biraz sonra yeniden denenir.': 'Notes changed during the sync; it will try again shortly.',
  'Kasa klasörü yerinde değil; hiçbir şey eşitlenmedi.': 'The vault folder is missing; nothing was synced.',
  'Bu bilgisayarda anahtarı şifreli saklama olanağı yok; açık metin olarak saklanmayacağı için bağlanılamıyor.':
    'This computer has no way to store the token encrypted; it won’t be stored in plain text, so connecting isn’t possible.',
  'Bu kasa git ile eşitleniyor. Aynı kasada iki yöntem birden çalışamaz: önce “Gelişmiş: git” bölümünde uzak depo adresini boşaltıp kaydet.':
    'This vault syncs with git. Two methods can’t run on the same vault: first clear and save the remote URL under “Advanced: sync with git”.',
  'Bu kasa GitHub’a bağlı değil.': 'This vault isn’t connected to GitHub.',
  'Kasadaki bir dosya okunamadı ya da yazılamadı.': 'A file in the vault couldn’t be read or written.',
  'GitHub isteği reddetti.': 'GitHub rejected the request.',
  'Eşitleme tamamlanamadı.': 'The sync couldn’t be completed.',
  'Bağlandı.': 'Connected.',
  'Bağlantı kesildi. Notların bu cihazda ve GitHub’da olduğu gibi duruyor.': 'Disconnected. Your notes stay as they are on this device and on GitHub.',
  'Eşitleme çok sayıda dosyayı silecek ({0}). Onayın bekleniyor; henüz hiçbir şey silinmedi.': 'The sync would delete many files ({0}). Waiting for your confirmation; nothing has been deleted yet.',
  '{0} dosya alındı': (count) => `${n(count, 'file')} downloaded`,
  '{0} dosya gönderildi': (count) => `${n(count, 'file')} uploaded`,
  '{0} dosya iki cihazda da değişmişti: iki sürüm de saklandı.': (count) => `${n(count, 'file')} had changed on both devices: both versions were kept.`,
  'GitHub istek sınırına ulaşıldı; biraz sonra kaldığı yerden sürer.': 'GitHub’s request limit was reached; it will continue shortly.',
  'GitHub istek sınırına ulaşıldı; {0} sularında kaldığı yerden sürer.': 'GitHub’s request limit was reached; it will continue around {0}.',
  'güvenli olmayan yol': 'unsafe path',
  'ad Windows ya da Android’de geçersiz': 'the name isn’t valid on Windows or Android',
  'aynı adın yalnız büyük/küçük harfi farklı bir eşi var ya da aynı adda klasör var': 'another file or folder has the same name (ignoring upper/lower case)',
  'sembolik bağlantı ya da alt modül': 'symbolic link or submodule',
  'dosya çok büyük': 'the file is too large',
  'GitHub dosyayı kabul etmedi': 'GitHub didn’t accept the file',
  'Depoyu “kullanıcı/depo” biçiminde yaz (ör. ayse/notlarim).': 'Write the repository as “user/repository” (e.g. ayse/notlarim).',
};
