// Hatırlatma bildirimleri (Android): @capacitor/local-notifications üzerinde shared/reminders.js'in beklediği uçlar.
// Kurulan bildirimleri eklenti saklar ve yeniden başlatınca kendisi geri kurar; saat dilimi değişince ve uygulama
// güncellenince ReminderTimeReceiver.java yeniden kurdurur.
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { NotificationPort } from '../../shared/reminders.js';

const CHANNEL = 'reminders';
const ACTIONS = 'reminder';
const DONE = 'done';

const state = (value: string) => (value === 'granted' || value === 'denied' ? value : 'prompt');
const toIds = (ids: number[]) => ids.map((id) => ({ id }));

export function capacitorNotifications(): NotificationPort {
  const exact = async () => (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
  const channel = (name: string, description: string) => LocalNotifications.createChannel({ id: CHANNEL, name, description, importance: 4, visibility: 0, vibration: true });
  return {
    async setup({ channel: name, about, done }) {
      await channel(name, about);
      await LocalNotifications.deleteChannel({ id: 'default' }).catch(() => {}); // Eklentinin kullanılmayan "Default" kanalı.
      // Eylem düğmesi uygulamayı açar; görev orada tamamlanır (not dosyasını yalnız uygulama değiştirir).
      await LocalNotifications.registerActionTypes({ types: [{ id: ACTIONS, actions: [{ id: DONE, title: done }] }] });
    },
    permission: async () => state((await LocalNotifications.checkPermissions()).display),
    request: async () => state((await LocalNotifications.requestPermissions()).display),
    exact,
    openExact: () => LocalNotifications.changeExactNotificationSetting(),
    muted: async () => (await LocalNotifications.listChannels()).channels.some((c) => c.id === CHANNEL && c.importance === 0),
    stored: async () => (await LocalNotifications.getPending()).notifications.map(({ id, extra }) => ({ id, extra })),
    shown: async () => (await LocalNotifications.getDeliveredNotifications()).notifications.map((n) => n.id),
    async schedule(items) {
      const notifications = items.map(
        ({ id, at, title, body, exact: wantExact, extra }): LocalNotificationSchema => ({
          id,
          title,
          body,
          extra,
          channelId: CHANNEL,
          schedule: { at: new Date(at), allowWhileIdle: true },
          // İzin yokken "tam zamanlı" istenirse eklenti sistem ayarını kendiliğinden açar; bu yüzden durum açıkça verilir.
          isExactNotification: wantExact,
          ...(extra.defter ? { actionTypeId: ACTIONS } : {}),
        }),
      );
      await LocalNotifications.schedule({ notifications });
    },
    cancel: (ids) => LocalNotifications.cancel({ notifications: toIds(ids) }),
    async clear(ids) {
      await LocalNotifications.cancel({ notifications: toIds(ids) });
      await LocalNotifications.removeDeliveredNotificationsById({ ids });
    },
    onAction(cb) {
      void LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => cb({ id: notification.id, action: actionId === DONE ? 'done' : 'open', extra: notification.extra }));
    },
    onReceived(cb) {
      void LocalNotifications.addListener('localNotificationReceived', () => cb());
    },
  };
}
