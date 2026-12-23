package local.defter.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * Hatırlatmalar duvar saatine göredir, alarmlar ise mutlak ana kurulur: saat dilimi değişince uygulama açılmadan yeni ana
 * taşınır. Uygulama güncellenince de (bildirim simgesinin kimliği değişebilir) alarmlar baştan kurulur. Kayıtlar
 * @capacitor/local-notifications eklentisinindir (NotificationStorage.kt); yeniden kurmayı onun açılış alıcısı yapar.
 */
public class ReminderTimeReceiver extends BroadcastReceiver {

    private static final String STORE = "NOTIFICATION_STORE";
    private static final String RESTORE = "com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        SimpleDateFormat wall = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        long now = System.currentTimeMillis();

        SharedPreferences store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = store.edit();
        for (Map.Entry<String, ?> entry : store.getAll().entrySet()) {
            try {
                JSONObject item = new JSONObject((String) entry.getValue());
                JSONObject extra = item.getJSONObject("extra");
                JSONObject schedule = item.getJSONObject("schedule");
                if (utc.parse(schedule.getString("at")).getTime() <= now) continue; // Zaten gösterildi.
                long at = wall.parse(extra.getString("local")).getTime();
                extra.put("at", at);
                // Yeni dilimde saati geçmişse hemen gösterilir.
                schedule.put("at", utc.format(new Date(Math.max(at, now + 15000))));
                editor.putString(entry.getKey(), item.toString());
            } catch (Exception e) {
                // Hatırlatma olmayan ya da okunamayan kayıt olduğu gibi kalır.
            }
        }
        editor.commit();
        context.sendBroadcast(new Intent().setClassName(context, RESTORE));
    }
}
