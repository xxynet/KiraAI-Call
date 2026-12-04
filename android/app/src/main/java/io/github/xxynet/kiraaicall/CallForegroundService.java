package io.github.xxynet.kiraaicall;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.ResultReceiver;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;

public class CallForegroundService extends Service {
    static final String HANGUP = "io.github.xxynet.kiraaicall.HANGUP";
    private static final String CHANNEL = "active-call";
    private static final int NOTIFICATION = 4101;
    interface Listener {
        boolean isCallRequested();
        void onTick();
        void onHangup();
        void onStopped();
    }
    // The listener is detached when the bridge is destroyed; no Activity is kept alive after teardown.
    static volatile Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private boolean started;
    private long renewWakeAt;
    private final Runnable clock = new Runnable() {
        @Override public void run() {
            if (!started) return;
            if (listener == null || !listener.isCallRequested()) { stopSelf(); return; }
            if (SystemClock.elapsedRealtime() >= renewWakeAt) renewWakeLock();
            listener.onTick();
            handler.postDelayed(this, 50);
        }
    };

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || listener == null || !listener.isCallRequested()) { stopSelf(); return START_NOT_STICKY; }
        if (HANGUP.equals(intent.getAction())) {
            listener.onHangup();
            // Allow the bridge to send hangup and dispose audio, with a native cleanup deadline.
            handler.postDelayed(this::stopSelf, 5000);
            return START_NOT_STICKY;
        }
        ResultReceiver result = intent.getParcelableExtra("result");
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(CHANNEL,
                    intent.getStringExtra("channel"), NotificationManager.IMPORTANCE_LOW);
                channel.setSound(null, null);
                channel.enableVibration(false);
                getSystemService(NotificationManager.class).createNotificationChannel(channel);
            }
            Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent content = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            PendingIntent hangup = PendingIntent.getService(this, 1,
                new Intent(this, CallForegroundService.class).setAction(HANGUP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(io.github.xxynet.kiraaicall.R.drawable.ic_call_notification)
                .setContentTitle(intent.getStringExtra("title"))
                .setContentText(intent.getStringExtra("text"))
                .setContentIntent(content)
                .addAction(0, intent.getStringExtra("hangup"), hangup)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(NOTIFICATION, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION, notification);
            }
            if (!started) {
                wakeLock = getSystemService(PowerManager.class).newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":active-call");
                wakeLock.setReferenceCounted(false);
                renewWakeLock();
                started = true;
                handler.post(clock);
            }
            if (result != null) result.send(1, null);
        } catch (Exception error) {
            Log.e("KiraAI.Call", "Unable to start call foreground service", error);
            android.os.Bundle details = new android.os.Bundle();
            details.putString("error", error.toString());
            if (result != null) result.send(0, details);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void renewWakeLock() {
        // Renew only during the active call; the lease also bounds cleanup if the main thread stalls.
        wakeLock.acquire(10 * 60 * 1000L);
        renewWakeAt = SystemClock.elapsedRealtime() + 5 * 60 * 1000L;
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        // Closing the task is different from switching apps. Never leave an orphan microphone.
        if (listener != null) listener.onHangup();
        handler.postDelayed(this::stopSelf, 5000);
    }

    @Override public void onDestroy() {
        started = false;
        handler.removeCallbacksAndMessages(null);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        if (listener != null) listener.onStopped();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
