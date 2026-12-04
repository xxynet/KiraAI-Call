package io.github.xxynet.kiraaicall;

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
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

@CapacitorPlugin(name = "CredentialVault")
public class CredentialVaultPlugin extends Plugin {
    private static final String ALIAS = "io.github.xxynet.kiraaicall.credentials.v1";
    private static final String PREFERENCES = "kira_call_encrypted_credentials";
    private static final String ENTRY = "login";
    private static final byte[] AAD = "KiraAI.Call.credentials.v1".getBytes(StandardCharsets.UTF_8);
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = keyStore();
        if (store.containsAlias(ALIAS)) {
            return ((KeyStore.SecretKeyEntry) store.getEntry(ALIAS, null)).getSecretKey();
        }
        if (!create) throw new IllegalStateException("Saved credential key is unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false)
            .build());
        return generator.generateKey();
    }

    @PluginMethod
    public void read(PluginCall call) {
        io.execute(() -> {
            try {
                String stored = preferences().getString(ENTRY, null);
                JSObject result = new JSObject();
                if (stored != null) {
                    JSONObject record = new JSONObject(stored);
                    if (record.getInt("version") != 1) throw new IllegalStateException("Unsupported credential record");
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(record.getString("iv"), Base64.NO_WRAP)));
                    cipher.updateAAD(AAD);
                    byte[] plain = cipher.doFinal(Base64.decode(record.getString("encrypted"), Base64.NO_WRAP));
                    result.put("value", new String(plain, StandardCharsets.UTF_8));
                }
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Unable to decrypt saved credentials", error);
            }
        });
    }

    @PluginMethod
    public void save(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.length() > 65536) {
            call.reject("Invalid credential payload");
            return;
        }
        io.execute(() -> {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key(true));
                cipher.updateAAD(AAD);
                byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                JSONObject record = new JSONObject();
                record.put("version", 1);
                record.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
                record.put("encrypted", Base64.encodeToString(encrypted, Base64.NO_WRAP));
                if (!preferences().edit().putString(ENTRY, record.toString()).commit()) {
                    throw new IllegalStateException("Credential write did not complete");
                }
                call.resolve();
            } catch (Exception error) {
                call.reject("Unable to encrypt and save credentials", error);
            }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        io.execute(() -> {
            try {
                if (!preferences().edit().remove(ENTRY).commit()) {
                    throw new IllegalStateException("Credential removal did not complete");
                }
                KeyStore store = keyStore();
                if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
                call.resolve();
            } catch (Exception error) {
                call.reject("Unable to remove saved credentials", error);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdown();
        super.handleOnDestroy();
    }
}
