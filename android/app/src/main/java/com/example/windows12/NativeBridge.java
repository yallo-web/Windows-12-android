package com.example.windows12;

import android.util.Base64;
import android.webkit.JavascriptInterface;

/**
 * Мост между веб-частью Windows 12 и нативным сервером локальных проектов.
 * Доступен из JavaScript как window.W12Native (см. js/apps/projects.js).
 *
 * Методы вызываются из фонового потока WebView, поэтому они потокобезопасны (см. LanServer).
 */
public final class NativeBridge {

    private final LanServer lan;
    private final MainActivity activity;

    public NativeBridge(LanServer lan, MainActivity activity) {
        this.lan = lan;
        this.activity = activity;
    }

    /** Передать файл проекта серверу. base64 — содержимое файла в base64. */
    @JavascriptInterface
    public void publish(String project, String path, String base64, String mime) {
        if (project == null || path == null || base64 == null) return;
        try {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            lan.publish(project, path, data, mime);
        } catch (IllegalArgumentException ignored) {
            // некорректный base64 — файл пропускаем
        }
    }

    /** Убрать проект из локальной сети. */
    @JavascriptInterface
    public void unpublish(String project) {
        if (project != null) lan.unpublish(project);
    }

    /** Адрес сервера в формате JSON. */
    @JavascriptInterface
    public String info() {
        return lan.info();
    }

    /** Начать запись экрана. Android спросит разрешение; ход и результат веб-часть узнаёт из recordStatus(). */
    @JavascriptInterface
    public void recordStart(boolean mic) {
        if (activity != null) activity.startScreenRecording(mic);
    }

    /** Остановить запись и сохранить файл. */
    @JavascriptInterface
    public void recordStop() {
        ScreenRecorder.stop();
    }

    /** Состояние записи в JSON: state, elapsed, mic, error, size. */
    @JavascriptInterface
    public String recordStatus() {
        return ScreenRecorder.status();
    }

    /** Кусок готовой записи в base64. */
    @JavascriptInterface
    public String recordChunk(long offset, int length) {
        return ScreenRecorder.readChunk(offset, length);
    }

    /** Удалить готовую запись на телефоне (после того как веб-часть её сохранила). */
    @JavascriptInterface
    public void recordDiscard() {
        ScreenRecorder.discard();
    }
}
