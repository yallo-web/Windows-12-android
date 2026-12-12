package com.example.windows12;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Служба переднего плана на время записи экрана. Android 14+ требует, чтобы MediaProjection
 * использовался только из службы с типом mediaProjection, поэтому запись ведётся внутри неё.
 * Служба работает, пока идёт запись, и показывает уведомление.
 */
public class RecordService extends Service {

    static final String EXTRA_RESULT = "result";
    static final String EXTRA_DATA = "data";
    static final String EXTRA_MIC = "mic";

    private static final String CHANNEL = "screen-record";
    private static final int NOTIF_ID = 7;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        createChannel();
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIF_ID, n);
        }
        if (intent == null) {
            finishRecording();
            return START_NOT_STICKY;
        }
        int code = intent.getIntExtra(EXTRA_RESULT, 0);
        Intent data = intent.getParcelableExtra(EXTRA_DATA);
        boolean mic = intent.getBooleanExtra(EXTRA_MIC, false);
        if (data == null) {
            ScreenRecorder.fail("Нет разрешения на запись экрана");
            finishRecording();
            return START_NOT_STICKY;
        }
        ScreenRecorder.begin(this, this, code, data, mic);
        return START_NOT_STICKY;
    }

    /** Убирает уведомление и останавливает службу (запись закончилась или не началась) */
    void finishRecording() {
        stopForeground(true);
        stopSelf();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Запись экрана", NotificationManager.IMPORTANCE_LOW);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        return b.setContentTitle("Запись экрана")
                .setContentText("Windows 12 записывает экран")
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setOngoing(true)
                .build();
    }
}
