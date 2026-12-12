package com.example.windows12;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.IOException;
import java.util.Arrays;

/**
 * Открывает веб-версию Windows 12 (папка assets/web) внутри WebView.
 * Страница грузится через https://appassets.androidplatform.net/, поэтому
 * localStorage, IndexedDB, Web Worker и WebAssembly (DOOM) работают штатно.
 *
 * Дополнительно: запускает LAN-сервер локальных проектов (LanServer) и отдаёт веб-части
 * мост window.W12Native (NativeBridge), а также выдаёт WebView доступ к микрофону
 * для записи экрана — только к нему, камера и остальное не выдаются.
 */
public class MainActivity extends Activity {

    private static final String TAG = "Windows12";
    private static final String START_URL =
            "https://appassets.androidplatform.net/assets/web/index.html";
    private static final int REQ_AUDIO = 7001;
    private static final int REQ_MIC_REC = 7003;   // микрофон для записи экрана
    private static final int REQ_SCREEN = 7002;    // разрешение на запись экрана

    private WebView webView;
    private LanServer lanServer;
    private PermissionRequest pendingAudioRequest;
    private boolean recWantMic;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView = new WebView(this);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);

        // Сервер локальных проектов: отдаёт файлы, которые веб-часть опубликовала через мост
        lanServer = new LanServer();
        try {
            lanServer.start();
        } catch (IOException e) {
            Log.w(TAG, "LAN-сервер не запущен (порт " + LanServer.PORT + " занят?): " + e.getMessage());
        }
        webView.addJavascriptInterface(new NativeBridge(lanServer, this), "W12Native");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> handlePermissionRequest(request));
            }
        });

        setContentView(webView);
        hideSystemUi();
        webView.loadUrl(START_URL);
    }

    /** Веб-часть просит доступ к микрофону (запись экрана). Остальное не выдаём. */
    private void handlePermissionRequest(PermissionRequest request) {
        String[] wanted = request.getResources();
        boolean audio = Arrays.asList(wanted).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
        if (!audio) {
            request.deny();
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            pendingAudioRequest = request;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
        }
    }

    /**
     * Веб-часть начинает запись экрана (из моста, поток WebView). Сначала спрашиваем микрофон,
     * если он нужен и не выдан; затем системный запрос на запись экрана. Без микрофона запись всё равно идёт.
     */
    void startScreenRecording(final boolean mic) {
        runOnUiThread(() -> {
            ScreenRecorder.markStarting(mic);
            if (mic && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                recWantMic = true;
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQ_MIC_REC);
            } else {
                askScreenCapture(mic);
            }
        });
    }

    private void askScreenCapture(boolean mic) {
        recWantMic = mic;
        try {
            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
            startActivityForResult(mpm.createScreenCaptureIntent(), REQ_SCREEN);
        } catch (RuntimeException e) {
            ScreenRecorder.fail("Запись экрана недоступна на этом устройстве");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_SCREEN) return;
        if (resultCode != RESULT_OK || data == null) {
            ScreenRecorder.fail("Запись экрана не разрешена");
            return;
        }
        // Микрофон пишем только если разрешение выдано
        boolean mic = recWantMic && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        Intent svc = new Intent(this, RecordService.class)
                .putExtra(RecordService.EXTRA_RESULT, resultCode)
                .putExtra(RecordService.EXTRA_DATA, data)
                .putExtra(RecordService.EXTRA_MIC, mic);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(svc);
        else startService(svc);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MIC_REC) {
            // Даже если микрофон не выдан, запись экрана продолжается без звука
            askScreenCapture(recWantMic);
            return;
        }
        if (requestCode == REQ_AUDIO && pendingAudioRequest != null) {
            boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (ok) pendingAudioRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else pendingAudioRequest.deny();
            pendingAudioRequest = null;
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    public void onBackPressed() {
        // Назад не закрывает приложение внутри веб-ОС, а работает как Esc в ней.
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));",
                    null);
        }
    }
}
