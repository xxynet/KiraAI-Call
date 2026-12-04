package io.github.xxynet.kiraaicall;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "CallBackground", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class CallBackgroundPlugin extends Plugin implements CallForegroundService.Listener {
    private PluginCall pending;
    private boolean active;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable startTimeout = () -> {
        PluginCall call = pending;
        pending = null;
        stopService();
        if (call != null) call.reject("Call foreground service start timed out");
    };

    @Override public void load() { CallForegroundService.listener = this; }

    @PluginMethod public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (pending != null || active) { call.reject("A call service is already active"); return; }
            pending = call;
            if (getPermissionState("microphone") != PermissionState.GRANTED) {
                requestPermissionForAlias("microphone", call, "microphoneResult");
            } else requestNotifications(call);
        });
    }

    @PermissionCallback private void microphoneResult(PluginCall call) {
        if (call == null || call != pending) return;
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            pending = null;
            call.reject("Microphone permission denied", "PERMISSION_DENIED");
        } else requestNotifications(call);
    }

    private void requestNotifications(PluginCall call) {
        PermissionState permission = getPermissionState("notifications");
        if (Build.VERSION.SDK_INT >= 33 && (permission == PermissionState.PROMPT
                || permission == PermissionState.PROMPT_WITH_RATIONALE)) {
            requestPermissionForAlias("notifications", call, "notificationResult");
        } else begin(call);
    }

    @PermissionCallback private void notificationResult(PluginCall call) {
        // Notification denial must not deny microphone use or prevent an ongoing call.
        begin(call);
    }

    private void begin(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (call == null || call != pending) return;
            if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {
                pending = null;
                call.reject("Return to the app before starting a call");
                return;
            }
            Intent intent = new Intent(getContext(), CallForegroundService.class);
            for (String key : new String[] { "channel", "title", "text", "hangup" })
                intent.putExtra(key, call.getString(key, ""));
            intent.putExtra("result", new ResultReceiver(handler) {
                @Override protected void onReceiveResult(int code, Bundle data) {
                    if (pending != call) return;
                    pending = null;
                    handler.removeCallbacks(startTimeout);
                    if (code == 1) {
                        active = true;
                        call.resolve();
                    } else {
                        stopService();
                        call.reject(data == null ? "Call foreground service failed" : data.getString("error"));
                    }
                }
            });
            try {
                handler.postDelayed(startTimeout, 10000);
                ContextCompat.startForegroundService(getContext(), intent);
            } catch (Exception error) {
                pending = null;
                handler.removeCallbacks(startTimeout);
                stopService();
                call.reject("Unable to start call foreground service", error);
            }
        });
    }

    @PluginMethod public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelStart();
            stopService();
            call.resolve();
        });
    }

    private void cancelStart() {
        handler.removeCallbacks(startTimeout);
        PluginCall call = pending;
        pending = null;
        if (call != null) call.reject("Call start was cancelled", "CANCELLED");
    }

    private void stopService() {
        active = false;
        getContext().stopService(new Intent(getContext(), CallForegroundService.class));
    }

    @Override public boolean isCallRequested() { return pending != null || active; }

    @Override public void onTick() {
        if (active) notifyListeners("tick", new JSObject());
    }

    @Override public void onHangup() {
        notifyListeners("hangup", new JSObject());
    }

    @Override public void onStopped() {
        if (active) {
            active = false;
            notifyListeners("stopped", new JSObject());
        }
    }

    @Override protected void handleOnDestroy() {
        cancelStart();
        stopService();
        if (CallForegroundService.listener == this) CallForegroundService.listener = null;
    }
}
