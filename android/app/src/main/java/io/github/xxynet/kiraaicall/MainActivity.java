package io.github.xxynet.kiraaicall;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.splashscreen.SplashScreenViewProvider;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private String appearanceMode = "system";
    private boolean frontendReady = false;
    private boolean revealRequested = false;
    private SplashScreenViewProvider splashView;
    private final Handler startupHandler = new Handler(Looper.getMainLooper());
    private final Runnable startupTimeout = () -> {
        Log.e("KiraAI.Startup", "Frontend first-frame readiness timed out after 10 seconds");
        dismissSplash();
    };
    private Insets systemInsets = Insets.NONE;
    private int keyboardHeight = 0;
    private String lastInsetsScript;
    private WebViewListener pageListener;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        appearanceMode = readAppearanceMode();
        registerPlugin(CredentialVaultPlugin.class);
        registerPlugin(AppAppearancePlugin.class);
        registerPlugin(CallBackgroundPlugin.class);
        super.onCreate(savedInstanceState);
        // Retain the overlay without blocking the WebView's first draw or compositor callbacks.
        splash.setOnExitAnimationListener(provider -> {
            splashView = provider;
            applyAppearance();
            if (frontendReady) dismissSplash();
        });
        applyAppearance();
        configureInsets();
        startupHandler.postDelayed(startupTimeout, 10000);
    }

    public void revealApp() {
        if (revealRequested || isDestroyed()) return;
        revealRequested = true;
        publishInsets(true);
        getBridge().getWebView().postVisualStateCallback(1, new WebView.VisualStateCallback() {
            @Override
            public void onComplete(long requestId) {
                if (isDestroyed()) return;
                dismissSplash();
            }
        });
    }

    private void dismissSplash() {
        frontendReady = true;
        startupHandler.removeCallbacks(startupTimeout);
        if (splashView != null) {
            splashView.remove();
            splashView = null;
        }
    }

    private void configureInsets() {
        // Keep the layout viewport at full height: the IME overlays navigation instead of lifting it.
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, insets) -> {
            systemInsets = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            keyboardHeight = insets.isVisible(WindowInsetsCompat.Type.ime())
                ? insets.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0;
            view.setPadding(systemInsets.left, 0, systemInsets.right, 0);
            publishInsets(false);
            // Explicit CSS variables carry safe areas on both older and newer WebViews.
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    | WindowInsetsCompat.Type.ime(), Insets.NONE)
                .setVisible(WindowInsetsCompat.Type.ime(), false)
                .build();
        });
        if (getBridge() != null) {
            pageListener = new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) { publishInsets(true); }
            };
            getBridge().addWebViewListener(pageListener);
        }
        ViewCompat.requestApplyInsets(getWindow().getDecorView());
    }

    private void publishInsets(boolean force) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        float density = getResources().getDisplayMetrics().density;
        int keyboard = Math.round(keyboardHeight / density);
        String script = String.format(Locale.US,
            "(function(){const s=document.documentElement.style;"
                + "s.setProperty('--safe-area-inset-top','%dpx');"
                + "s.setProperty('--safe-area-inset-right','%dpx');"
                + "s.setProperty('--safe-area-inset-bottom','%dpx');"
                + "s.setProperty('--safe-area-inset-left','%dpx');"
                + "s.setProperty('--keyboard-inset-bottom','%dpx');"
                + "window.dispatchEvent(new CustomEvent('kira-insets-change',{detail:{keyboard:%d}}));})()",
            Math.round(systemInsets.top / density), Math.round(systemInsets.right / density),
            Math.round(systemInsets.bottom / density), Math.round(systemInsets.left / density), keyboard, keyboard);
        if (force || !script.equals(lastInsetsScript)) {
            lastInsetsScript = script;
            getBridge().getWebView().evaluateJavascript(script, null);
        }
    }

    private String readAppearanceMode() {
        // Reuse the existing nonsecret Capacitor settings instead of maintaining another preference.
        String stored = getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
            .getString("kira-call:settings", null);
        if (stored != null) {
            try {
                String mode = new JSONObject(stored).optString("theme", "system");
                if (mode.equals("light") || mode.equals("dark")) return mode;
            } catch (Exception error) {
                Log.e("KiraAI.Appearance", "Unable to read saved appearance", error);
            }
        }
        return "system";
    }

    public void setAppearanceMode(String mode) {
        appearanceMode = mode;
        applyAppearance();
    }

    @SuppressWarnings("deprecation")
    private void applyAppearance() {
        boolean dark = appearanceMode.equals("dark") || (appearanceMode.equals("system") &&
            (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        int background = Color.parseColor(dark ? "#111B22" : "#F8FAFB");
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        // These setters also make system bars transparent on pre-edge-to-edge Android versions.
        window.setStatusBarColor(Color.TRANSPARENT);
        // Android 7 cannot draw dark navigation icons, so retain a readable dark backing there.
        window.setNavigationBarColor(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? Color.TRANSPARENT : Color.parseColor("#17232D"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        window.setBackgroundDrawable(new ColorDrawable(background));
        window.getDecorView().setBackgroundColor(background);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(background);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        // Apply after Capacitor updates its own system bar defaults.
        applyAppearance();
    }

    @Override
    public void onDestroy() {
        dismissSplash();
        if (getBridge() != null && pageListener != null) getBridge().removeWebViewListener(pageListener);
        super.onDestroy();
    }

    @Override
    public void onResume() {
        super.onResume();
        applyAppearance();
    }
}
