package com.example.windows12;

import android.content.Context;
import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import android.view.WindowManager;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Запись экрана (MediaProjection + MediaRecorder). Видео — H.264 в .mp4, звук — микрофон (AAC).
 *
 * Жизненный цикл: markStarting → (разрешение пользователя) → begin → REC → stop → SAVING → DONE.
 * Веб-часть опрашивает status(), забирает файл частями через readChunk() и вызывает discard().
 * Все публичные методы синхронизированы: их вызывают поток WebView, главный поток и фоновый поток остановки.
 */
public final class ScreenRecorder {

    private static final String TAG = "Windows12Rec";

    public static final String IDLE = "idle";
    public static final String STARTING = "starting";
    public static final String REC = "rec";
    public static final String SAVING = "saving";
    public static final String DONE = "done";
    public static final String ERROR = "error";

    /** Большая сторона не больше этого значения: меньше памяти и места, видео всё равно чёткое */
    private static final int MAX_SHORT_SIDE = 720;

    private static String state = IDLE;
    private static String error = "";
    private static boolean mic;
    private static long startedAt;
    private static long elapsedMs;
    private static File file;
    private static MediaProjection projection;
    private static MediaRecorder recorder;
    private static VirtualDisplay display;
    private static RecordService service;

    private ScreenRecorder() {}

    /** Пользователь нажал «Начать запись»: ждём разрешения на запись экрана */
    static synchronized void markStarting(boolean wantMic) {
        if (state == REC || state == SAVING || state == STARTING) return;
        state = STARTING;
        error = "";
        mic = wantMic;
        file = null;
    }

    /** Разрешение получено, служба переднего плана запущена: начинаем запись */
    static synchronized void begin(RecordService svc, Context ctx, int resultCode, Intent data, boolean wantMic) {
        if (!STARTING.equals(state)) {          // запрос отменили до того, как пришёл ответ
            svc.finishRecording();
            return;
        }
        service = svc;
        try {
            MediaProjectionManager mpm = (MediaProjectionManager) ctx.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = mpm.getMediaProjection(resultCode, data);
            if (projection == null) throw new IllegalStateException("нет доступа к экрану");
            // Android 14+: обратный вызов нужен до создания VirtualDisplay; вызывается, если запись остановили системой
            projection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() { stopInternal(); }
            }, null);

            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            DisplayMetrics dm = new DisplayMetrics();
            Display d = wm.getDefaultDisplay();
            d.getRealMetrics(dm);
            float k = Math.min(1f, MAX_SHORT_SIDE / (float) Math.min(dm.widthPixels, dm.heightPixels));
            int w = even(Math.round(dm.widthPixels * k));
            int h = even(Math.round(dm.heightPixels * k));

            File dir = new File(ctx.getFilesDir(), "recordings");
            dir.mkdirs();
            File out = new File(dir, "screen-" + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date()) + ".mp4");

            recorder = new MediaRecorder();
            if (wantMic) recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            if (wantMic) {
                recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                recorder.setAudioEncodingBitRate(128000);
                recorder.setAudioSamplingRate(44100);
            }
            recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            recorder.setVideoSize(w, h);
            recorder.setVideoFrameRate(30);
            recorder.setVideoEncodingBitRate(3000000);
            recorder.setOutputFile(out.getAbsolutePath());
            recorder.prepare();

            display = projection.createVirtualDisplay("Windows12Rec", w, h, dm.densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, recorder.getSurface(), null, null);
            recorder.start();

            file = out;
            mic = wantMic;
            startedAt = SystemClock.elapsedRealtime();
            state = REC;
            error = "";
            Log.i(TAG, "запись начата: " + w + "x" + h + (wantMic ? ", с микрофоном" : ", без звука"));
        } catch (RuntimeException | IOException e) {
            Log.w(TAG, "не удалось начать запись", e);
            error = "Не удалось начать запись: " + (e.getMessage() != null ? e.getMessage() : e.toString());
            state = ERROR;
            release();
            svc.finishRecording();
        }
    }

    /** Пользователь отказал в записи экрана (или системный диалог не открылся) */
    static synchronized void fail(String message) {
        if (!STARTING.equals(state)) return;
        state = ERROR;
        error = message;
    }

    /** Остановка по просьбе веб-части. Если запрос ещё ждёт разрешения, он отменяется. */
    static synchronized void stop() {
        if (STARTING.equals(state)) { state = IDLE; error = ""; return; }
        stopInternal();
    }

    /** Завершает запись и сохраняет файл. Остановку MediaRecorder выполняем в фоне: она может занять время. */
    private static synchronized void stopInternal() {
        if (!REC.equals(state)) return;
        state = SAVING;
        elapsedMs = SystemClock.elapsedRealtime() - startedAt;
        final MediaRecorder rec = recorder;
        final RecordService svc = service;
        new Thread(() -> {
            boolean ok = true;
            String msg = "";
            try {
                rec.stop();
            } catch (RuntimeException e) {
                ok = false;
                msg = "запись слишком короткая или прервана";
            }
            synchronized (ScreenRecorder.class) {
                release();
                if (ok && file != null && file.length() > 0) {
                    state = DONE;
                    error = "";
                } else {
                    state = ERROR;
                    error = msg.isEmpty() ? "файл записи пустой" : msg;
                }
                service = null;
            }
            if (svc != null) svc.finishRecording();
        }, "screen-record-stop").start();
    }

    /** Освобождает ресурсы записи (вызывать под блокировкой) */
    private static void release() {
        try { if (recorder != null) recorder.release(); } catch (RuntimeException ignored) {}
        recorder = null;
        if (display != null) { display.release(); display = null; }
        if (projection != null) {
            try { projection.stop(); } catch (RuntimeException ignored) {}
            projection = null;
        }
    }

    /** Состояние для веб-части в формате JSON */
    static synchronized String status() {
        try {
            long el = REC.equals(state) ? SystemClock.elapsedRealtime() - startedAt : elapsedMs;
            JSONObject o = new JSONObject();
            o.put("state", state);
            o.put("elapsed", el);
            o.put("mic", mic);
            o.put("error", error);
            o.put("size", DONE.equals(state) && file != null ? file.length() : 0);
            return o.toString();
        } catch (JSONException e) {
            return "{}";
        }
    }

    /** Кусок готовой записи в base64 (не больше 1 МБ за раз) */
    static synchronized String readChunk(long offset, int length) {
        if (!DONE.equals(state) || file == null || offset < 0 || length <= 0) return "";
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            long size = raf.length();
            if (offset >= size) return "";
            int n = (int) Math.min(Math.min(length, 1 << 20), size - offset);
            byte[] buf = new byte[n];
            raf.seek(offset);
            raf.readFully(buf);
            return Base64.encodeToString(buf, Base64.NO_WRAP);
        } catch (IOException e) {
            Log.w(TAG, "не удалось прочитать запись", e);
            return "";
        }
    }

    /** Веб-часть сохранила файл у себя: удаляем его на телефоне */
    static synchronized void discard() {
        if (DONE.equals(state) || ERROR.equals(state)) {
            if (file != null) file.delete();
            file = null;
            state = IDLE;
            error = "";
        }
    }

    private static int even(int v) {
        return Math.max(2, v - (v % 2));
    }
}
