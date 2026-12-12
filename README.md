# Windows 12 — десктопная версия + APK

```
web/      десктопная версия (чистый HTML/CSS/JS) — единственный источник
android/  Android-обёртка (WebView); web/ копируется в assets при сборке
.github/workflows/build.yml   сборка APK на GitHub Actions
LICENSES.txt                  демо-ключи
```

## Запуск на ПК
```
cd web && npm start      # http://localhost:8080
```

## Сборка APK
**GitHub:** залейте папку в репозиторий → вкладка Actions → *Build Windows 12 APK* → Artifacts → `Windows12-debug-apk`.
Для подписанного release добавьте секреты `KEYSTORE_BASE64` (base64 от .jks), `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`.

**Локально:** Android Studio → открыть папку `android/` → Build APK(s). Или `gradle -p android assembleDebug`.

## Режим рабочего стола в APK
В Android-приложении экран всегда ландшафтный и рисуется десктопной раскладкой 1366 px (см. скрипт в `web/index.html`), а не телефонной.
