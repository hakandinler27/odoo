/** Hatırlatma bildirimleri ve arka planda çalışma (src/reminders.ts, electron/reminders.js, electron/background.js). */
/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // ---------- Kart ----------
  'Ertele': 'Snooze',
  '10 dakika sonra': 'In 10 minutes',
  '1 saat sonra': 'In 1 hour',
  'Yarın 09:00': 'Tomorrow 09:00',
  'Ertelendi: {0}': 'Snoozed until {0}',
  'Bu hatırlatma başka bir kasadan; görmek için o kasayı aç.': 'This reminder is from another vault; open that vault to see it.',
  'Görev tamamlandı.': 'Task completed.',
  'Şifreli nottaki son değişiklikler kaydedilemediği için pencere açık bırakıldı.': 'The window was left open because the latest changes to the encrypted note could not be saved.',

  // ---------- Telefon izni ----------
  'Hatırlatmalar bildirim olarak gelsin mi?': 'Get reminders as notifications?',
  'Telefon, zamanı gelen ⏰ görevleri uygulama kapalıyken de bildirsin diye izin ister. İzin vermezsen yalnız uygulama açıkken görürsün.':
    'Your phone needs permission to notify you about ⏰ tasks while the app is closed. Without it you only see them while the app is open.',
  'İzin ver': 'Allow',
  'Şimdi değil': 'Not now',
  'Bildirim izni': 'Notification permission',
  'Bildirim izni kapalı. Telefonun Ayarlar → Uygulamalar → Onedaisy Note → Bildirimler bölümünden açabilirsin.': 'Notifications are turned off. You can allow them in your phone\'s Settings → Apps → Onedaisy Note → Notifications.',
  '“Görev hatırlatmaları” bildirim kanalı kapatılmış. Telefonun Ayarlar → Uygulamalar → Onedaisy Note → Bildirimler bölümünden aç.':
    'The “Task reminders” notification category is turned off. Turn it on in your phone\'s Settings → Apps → Onedaisy Note → Notifications.',
  'Hatırlatmaların uygulama kapalıyken de gelmesi için bildirim izni gerekir.': 'Reminders need notification permission to arrive while the app is closed.',
  'Hatırlatmalar uygulama kapalıyken de dakikasında gelir.': 'Reminders arrive on the minute, even while the app is closed.',
  'Hatırlatmalar gelir ama telefon pil için birkaç dakika geciktirebilir. Dakikasında gelmesi için “Alarmlar ve hatırlatıcılar” iznini aç.':
    'Reminders arrive, but your phone may delay them by a few minutes to save battery. Allow “Alarms & reminders” to get them on the minute.',
  'Ayarı aç': 'Open setting',

  // ---------- Ayarlar ----------
  '⏰ tarihi gelen görevler': 'Tasks whose ⏰ time has come',
  '⏰ tarihi gelen görevler sistem bildirimi olarak gelir.': 'You get a system notification when a task\'s ⏰ time comes.',
  '⏰ tarihi gelen görevler, uygulama açıkken kart olarak gösterilir.': 'Tasks whose ⏰ time has come are shown as a card while the app is open.',
  'Pencere kapanınca arka planda çalış': 'Keep running when the window is closed',
  'Hatırlatmalar pencere kapalıyken de gelsin diye Onedaisy Note saatin yanındaki simgede çalışmayı sürdürür. Tamamen kapatmak için simgeye sağ tıklayıp “Çık” de. Kapalıyken pencereyle birlikte uygulama da kapanır.':
    'Onedaisy Note stays in the icon next to the clock so reminders arrive with the window closed. To quit completely, right-click the icon and choose “Quit”. When this is off, closing the window quits the app.',
  'Windows ile birlikte başlat': 'Start with Windows',
  'Bilgisayar açılınca Onedaisy Note penceresiz, simge olarak başlar; böylece hatırlatmalar sen uygulamayı açmadan da gelir.':
    'Onedaisy Note starts as an icon, without a window, when you sign in, so reminders arrive even before you open the app.',
  'Bildirimleri dene': 'Try notifications',
  'Birkaç saniye sonra gerçek bir bildirim gösterir.': 'Shows a real notification after a few seconds.',
  'Test bildirimi gönder': 'Send test notification',
  'Windows bildirim ayarları': 'Windows notification settings',
  'Birkaç saniye içinde gelecek…': 'Arriving in a few seconds…',
  'Deneme bildirimi': 'Test notification',
  'Hatırlatmalar bu telefona böyle gelecek.': 'Reminders on this phone will look like this.',
  'Hatırlatmalar bu bilgisayara böyle gelecek.': 'Reminders on this computer will look like this.',
  'Bildirim birkaç saniye içinde gelecek; beklerken uygulamadan çıkabilirsin. Gelmezse telefonun pil ayarlarında Onedaisy Note\'u “kısıtlanmamış” yap.':
    'The notification will arrive in a few seconds; you can leave the app while you wait. If it doesn\'t arrive, set Onedaisy Note to “Unrestricted” in your phone\'s battery settings.',
  'Bu sistemde masaüstü bildirimi desteklenmiyor. Hatırlatmalar yalnız pencerede kart olarak gösterilir.': 'This system does not support desktop notifications. Reminders are only shown as cards in the window.',
  'Bildirimi görmediysen: Windows Ayarları → Sistem → Bildirimler bölümünde bildirimlerin ve Onedaisy Note\'un açık, “Rahatsız etmeyin”in kapalı olduğuna bak.':
    'If you didn\'t see it: in Windows Settings → System → Notifications, check that notifications and Onedaisy Note are on and “Do not disturb” is off.',
  'Sistem bildirimin gösterildiğini doğrulamadı.': 'The system did not confirm that the notification was shown.',
  'Bildirim gönderildi.': 'Notification sent.',
  'Sistem bildirimi göstermedi ({0}).': 'The system did not show the notification ({0}).',

  // ---------- Bildirim alanı simgesi ----------
  'Onedaisy Note\'u aç': 'Open Onedaisy Note',
  'Çık': 'Quit',
  'Onedaisy Note arka planda çalışmaya devam edecek': 'Onedaisy Note will keep running in the background',
  'Hatırlatmalar pencere kapalıyken de gelsin diye Onedaisy Note kapanmaz, saatin yanındaki simgeye çekilir. Açmak için simgeye tıkla, tamamen kapatmak için sağ tıklayıp “Çık” de.\n\nBunu Ayarlar → Editör bölümünden değiştirebilirsin; Windows ile birlikte başlatma seçeneği de oradadır.':
    'So that reminders arrive with the window closed, Onedaisy Note doesn\'t quit but moves to the icon next to the clock. Click the icon to open it, or right-click it and choose “Quit” to close it completely.\n\nYou can change this in Settings → Editor, where you can also make it start with Windows.',
  'Arka planda çalışmasın, kapat': 'Don\'t run in the background, quit',
};
