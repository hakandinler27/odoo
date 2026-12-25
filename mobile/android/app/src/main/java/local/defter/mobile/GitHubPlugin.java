package local.defter.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * GitHub eşitlemesinin Android yanı (arayüz tarafı: mobile/src/github.ts).
 * Erişim anahtarı, Android Keystore'dan çıkmayan bir AES anahtarıyla şifrelenip uygulamanın özel ayar dosyasında durur;
 * WebView'e geri verilmez: istekleri bu eklenti yapar ve yalnız https://api.github.com adresine gönderir.
 */
@CapacitorPlugin(name = "DefterGitHub")
public class GitHubPlugin extends Plugin {

    private static final String ORIGIN = "https://api.github.com";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "defter_github";
    private static final String PREFS = "defter_github"; // res/xml/backup_rules.xml ve data_extraction_rules.xml yedek dışında tutar.
    private static final int MAX_RESPONSE = 64 * 1024 * 1024;
    private static final String[] RESPONSE_HEADERS = {
        "retry-after",
        "x-ratelimit-remaining",
        "x-ratelimit-reset",
        "github-authentication-token-expiration"
    };

    private final ExecutorService pool = Executors.newFixedThreadPool(5);

    @Override
    protected void handleOnDestroy() {
        pool.shutdown();
        super.handleOnDestroy();
    }

    // ---------- Anahtar ----------

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (key != null) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    /** Kayıtlı anahtar; yoksa ya da (yedekten dönmüş telefon gibi) çözülemiyorsa null. */
    private String readToken(String vault) {
        String saved = prefs().getString(vault, null);
        if (saved == null) return null;
        try {
            String[] parts = saved.split(":");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception ex) {
            return null;
        }
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject res = new JSObject();
        try {
            res.put("value", secretKey() != null);
        } catch (Exception ex) {
            res.put("value", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void hasToken(PluginCall call) {
        JSObject res = new JSObject();
        res.put("value", readToken(call.getString("vault", "")) != null);
        call.resolve(res);
    }

    @PluginMethod
    public void setToken(PluginCall call) {
        String vault = call.getString("vault", "");
        String token = call.getString("token", "");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey()); // Her kayıtta Keystore'un ürettiği yeni IV.
            byte[] sealed = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            String value = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP);
            if (!prefs().edit().putString(vault, value).commit()) throw new IOException("prefs");
            call.resolve();
        } catch (Exception ex) {
            call.reject("keystore", "NO_STORAGE");
        }
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        prefs().edit().remove(call.getString("vault", "")).commit();
        call.resolve();
    }

    // ---------- İstek ----------

    @PluginMethod
    public void request(PluginCall call) {
        pool.execute(() -> send(call));
    }

    private void send(PluginCall call) {
        String path = call.getString("path", "");
        // Yalnız API yolları; sunucu adını değiştirebilecek hiçbir şey ("@", "//", "..") geçmez.
        if (!path.matches("/(repos/[A-Za-z0-9%._-]+/[A-Za-z0-9%._-]+(/.*)?|user/repos\\?.*)") || path.contains("..") || path.matches(".*[\\s\\\\#].*")) {
            call.reject("path", "BAD_REQUEST");
            return;
        }
        String token = call.getString("token");
        if (token == null) token = readToken(call.getString("vault", ""));
        if (token == null) {
            call.reject("token", "NO_TOKEN");
            return;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL(ORIGIN + path);
            if (!"https".equals(url.getProtocol()) || !"api.github.com".equals(url.getHost())) throw new IOException("host");
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(30_000);
            conn.setReadTimeout(120_000);
            conn.setRequestMethod(call.getString("method", "GET"));
            JSObject headers = call.getObject("headers", new JSObject());
            for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                String name = it.next();
                conn.setRequestProperty(name, headers.getString(name));
            }
            conn.setRequestProperty("User-Agent", "Onedaisy Note");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            String body = call.getString("body");
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int status = conn.getResponseCode();
            JSObject resHeaders = new JSObject();
            for (String name : RESPONSE_HEADERS) {
                String value = conn.getHeaderField(name);
                if (value != null) resHeaders.put(name, value);
            }
            JSObject res = new JSObject();
            res.put("status", status);
            res.put("headers", resHeaders);
            res.put("data", Base64.encodeToString(readAll(status >= 400 ? conn.getErrorStream() : conn.getInputStream()), Base64.NO_WRAP));
            call.resolve(res);
        } catch (IOException ex) {
            call.reject(ex.getClass().getSimpleName(), "NETWORK");
        } catch (Exception | OutOfMemoryError ex) {
            call.reject(ex.getClass().getSimpleName(), "FAILED");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in == null) return out.toByteArray();
        try (InputStream stream = in) {
            byte[] buffer = new byte[64 * 1024];
            for (int n = stream.read(buffer); n != -1; n = stream.read(buffer)) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_RESPONSE) throw new IOException("size");
            }
        }
        return out.toByteArray();
    }
}
